// Staged clustering: exact keys, then average-link fuzzy, then attach.
import { CONFIG } from './config.js';
import { features, shingles as mkShingles } from './normalize.js';
import { findEntities, familyOf, AMBIGUOUS } from '../detect/lexicon.js';

export function buildIdf(sentences) {
  const df = new Map();
  let N = 0;
  for (const s of sentences) {
    N++;
    for (const t of new Set(features(s).tokens)) df.set(t, (df.get(t) || 0) + 1);
  }
  const fn = (t) => Math.log((N + 1) / ((df.get(t) || 0) + 1)) + 1;
  fn.N = N;
  return fn;
}

function weightedJaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0, uni = 0;
  for (const [t, x] of a) { const y = b.get(t) || 0; inter += Math.min(x, y); uni += Math.max(x, y); }
  for (const [t, y] of b) if (!a.has(t)) uni += y;
  return uni ? inter / uni : 0;
}

const LIGHT_VERBS = new Set(['use', 'make', 'do', 'get', 'keep', 'put', 'go', 'let', 'have', 'need', 'want', 'try', 'give', 'take']);
// Generic nouns and pointers that say nothing about what the correction is: they never carry a merge alone.
export const GENERIC = new Set(['file', 'one', 'other', 'else', 'wrong', 'code', 'change', 'part', 'bit', 'place', 'work', 'right', 'new', 'same', 'whole', 'rest']);
const LOW = (t) => LIGHT_VERBS.has(t) || GENERIC.has(t);

/** Token weights: idf, with the leading content tokens (verb + object of the instruction) at full weight. */
export function tokenWeights(tokens, idf) {
  const m = new Map();
  let k = 0;
  for (const t of tokens || []) {
    const f = t === 'not' ? CONFIG.NOT_WEIGHT : LIGHT_VERBS.has(t) ? CONFIG.TAIL_WEIGHT : (k++ < CONFIG.LEAD_TOKENS ? 1 : CONFIG.TAIL_WEIGHT);
    m.set(t, Math.max(m.get(t) || 0, f * idf(t)));
  }
  return m;
}

function jaccardSet(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [s, l] = a.size < b.size ? [a, b] : [b, a];
  for (const x of s) if (l.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function vetoed(a, b) {
  if ((a.polarity === 'neg' && b.polarity === 'pos') || (a.polarity === 'pos' && b.polarity === 'neg')) return true;
  for (const ea of a.ents) for (const eb of b.ents) {
    if (ea !== eb && familyOf(ea) && familyOf(ea) === familyOf(eb)) return true;
  }
  return false;
}

export function sim(a, b, idf, gate = true) {
  prep(a, idf); prep(b, idf);
  if (vetoed(a, b)) return -Infinity;
  if (gate) {
    // two messages must share at least one informative token (not "not", a light verb or a generic noun) to merge
    let informative = false;
    if (a.tw && b.tw) for (const t of a.tw.keys()) if (t !== 'not' && !LOW(t) && b.tw.has(t)) { informative = true; break; }
    if (a.tw && b.tw && !informative && !(a.ents.length && a.ents.some((e) => b.ents.includes(e)))) return CONFIG.SIM_W_POLARITY * (a.polarity === b.polarity ? 1 : 0);
  }
  return CONFIG.SIM_W_TOKENS * weightedJaccard(a.tw, b.tw)
    + CONFIG.SIM_W_SHINGLES * jaccardSet(a.sh, b.sh)
    + CONFIG.SIM_W_POLARITY * (a.polarity === b.polarity ? 1 : 0);
}

function prep(sig, idf) {
  if (idf && sig.twIdf !== idf) { sig.tw = tokenWeights(sig.tokens, idf); sig.twIdf = idf; }
  if (!sig.sh) {
    sig.sh = mkShingles((sig.tokens || []).filter((t) => t !== 'not').join(' '));
    sig.ents = sig.type === 'cmd_failure' ? [] : [...new Set(findEntities(sig.quote).filter((e) => !AMBIGUOUS.has(e.entity) || e.raw !== e.raw.toLowerCase() || sig.quote.includes(`\`${e.raw}\``)).map((e) => e.entity))];
  }
  return sig;
}

function keyOf(s) {
  if (s.prefer && s.avoid) return `swap:${s.prefer}>${s.avoid}`;
  if (s.type === 'cmd_failure') return `cmd:${s.cmdSig}|${s.errSig}`;
  if (s.avoid) return `avoid:${s.avoid}`;
  if (s.prefer && s.polarity === 'pos') return `prefer:${s.prefer}`;
  return null;
}

const cmpSig = (a, b) => (a.ts || '').localeCompare(b.ts || '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Drop identical normalized quotes within DUP_WINDOW_SEC in one session. */
export function dedupeSignals(signals) {
  const seen = new Set();
  const lastByKey = new Map();
  const out = [];
  for (const s of [...signals].sort(cmpSig)) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const k = `${s.sessionId}|${s.type === 'cmd_failure' ? `cmd:${s.quote}` : (s.tokens || []).join(' ')}`;
    const t = s.ts ? Date.parse(s.ts) : NaN;
    const prev = lastByKey.get(k);
    if (prev != null && !Number.isNaN(t) && Math.abs(t - prev) <= CONFIG.DUP_WINDOW_SEC * 1000) continue;
    lastByKey.set(k, t);
    out.push(s);
  }
  return out;
}

function projectsOf(sigs) { return new Set(sigs.map((s) => s.project)); }
function shares(a, b) { for (const x of a) if (b.has(x)) return true; return false; }

/** Average-link agglomerative clustering with Lance-Williams updates. */
export function agglomerate(items, idf, threshold = CONFIG.T_MERGE) {
  const n = items.length;
  if (!n) return [];
  const S = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    S[i * n + i] = -Infinity;
    for (let j = i + 1; j < n; j++) { const v = sim(items[i], items[j], idf); S[i * n + j] = v; S[j * n + i] = v; }
  }
  const size = new Array(n).fill(1);
  const members = items.map((_, i) => [i]);
  const active = new Array(n).fill(true);
  const best = new Int32Array(n).fill(-1);
  const rowBest = (i) => {
    let bj = -1, bv = -Infinity;
    for (let j = 0; j < n; j++) if (active[j] && j !== i && S[i * n + j] > bv) { bv = S[i * n + j]; bj = j; }
    best[i] = bj;
  };
  for (let i = 0; i < n; i++) rowBest(i);
  for (;;) {
    let bi = -1, bv = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!active[i] || best[i] < 0) continue;
      const v = S[i * n + best[i]];
      const a = Math.min(i, best[i]);
      if (v > bv || (v === bv && bi >= 0 && a < Math.min(bi, best[bi]))) { bv = v; bi = i; }
    }
    if (bi < 0 || !(bv >= threshold)) break;
    let i = Math.min(bi, best[bi]), j = Math.max(bi, best[bi]);
    // merge j into i
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === i || k === j) continue;
      const v = (size[i] * S[i * n + k] + size[j] * S[j * n + k]) / (size[i] + size[j]);
      const vv = Number.isNaN(v) ? -Infinity : v;
      S[i * n + k] = vv; S[k * n + i] = vv;
    }
    size[i] += size[j];
    members[i] = members[i].concat(members[j]);
    active[j] = false;
    for (let k = 0; k < n; k++) {
      if (!active[k]) continue;
      if (k === i || best[k] === i || best[k] === j) rowBest(k);
      else if (best[k] >= 0 && S[k * n + i] > S[k * n + best[k]]) best[k] = i;
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (active[i]) out.push(members[i].sort((a, b) => a - b).map((k) => items[k]));
  return out;
}

function centroid(g, idf) {
  const m = new Map();
  for (const s of g) for (const [t, w] of tokenWeights(s.tokens, idf)) if (t !== 'not') m.set(t, (m.get(t) || 0) + w / g.length);
  return m;
}

function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (const [t, x] of a) { na += x * x; d += x * (b.get(t) || 0); }
  for (const y of b.values()) nb += y * y;
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

/**
 * Centroid pass: average-link under-merges clusters whose members vary a lot in wording
 * ("NOTES.md files" / "summary doc"). Merge pairs whose token centroids point the same way.
 */
function centroidMerge(groups, idf) {
  for (;;) {
    const cents = groups.map((g) => centroid(g, idf));
    let bi = -1, bj = -1, bv = CONFIG.T_CENTROID;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const v = cosine(cents[i], cents[j]);
        if (v < bv) continue;
        if (groups[i].some((a) => groups[j].some((b) => vetoed(a, b)))) continue;
        if (v > bv || bi < 0) { bv = v; bi = i; bj = j; }
      }
    }
    if (bi < 0) return groups;
    groups[bi] = groups[bi].concat(groups[bj]).sort(cmpSig);
    groups.splice(bj, 1);
  }
}

function avgSimToGroup(sig, group, idf, gate = true) {
  let s = 0, n = 0;
  for (const g of group) {
    if (g === sig || g.type === 'cmd_failure') continue;
    const v = sim(sig, g, idf, gate);
    if (v === -Infinity) return -Infinity;
    s += v; n++;
  }
  return n ? s / n : 0;
}

export function medoidOf(sigs, idf) {
  const text = sigs.filter((s) => s.type !== 'cmd_failure');
  const pool = text.length ? text : sigs;
  let best = null, bv = -Infinity;
  for (const s of pool) {
    const v = pool.length > 1 ? avgSimToGroup(s, pool, idf, false) : 1;
    const vv = v === -Infinity ? -1e9 : v;
    if (vv > bv + 1e-12 || (Math.abs(vv - bv) <= 1e-12 && best && (s.quote.length < best.quote.length || (s.quote.length === best.quote.length && cmpSig(s, best) < 0)))) {
      bv = vv; best = s;
    }
  }
  return best;
}

/**
 * Cluster signals. Returns raw clusters: {key, signals, medoid, keyed, conflictsWith?}
 * (before survival filtering when opts.all is set).
 */
export function clusterSignals(signals, idf, opts = {}) {
  const sigs = dedupeSignals(signals).map((x) => prep(x, idf));
  const keyed = new Map();
  const loose = [];
  for (const s of sigs) {
    const k = keyOf(s);
    if (k) { if (!keyed.has(k)) keyed.set(k, []); keyed.get(k).push(s); }
    else loose.push(s);
  }
  // fold avoid:y / prefer:x into the unique matching swap cluster sharing a project
  for (const k of [...keyed.keys()].sort()) {
    const m = /^(avoid|prefer):(.+)$/.exec(k);
    if (!m) continue;
    const group = keyed.get(k);
    const pj = projectsOf(group);
    const targets = [...keyed.keys()].filter((t) => {
      const sm = /^swap:(.+)>(.+)$/.exec(t);
      if (!sm) return false;
      return (m[1] === 'avoid' ? sm[2] === m[2] : sm[1] === m[2]) && shares(projectsOf(keyed.get(t)), pj);
    });
    if (targets.length === 1) { keyed.get(targets[0]).push(...group); keyed.delete(k); }
  }
  // unfixed command failures whose program has a fixed swap cluster join it
  for (const k of [...keyed.keys()].sort()) {
    if (!k.startsWith('cmd:')) continue;
    const group = keyed.get(k);
    const prog = group[0].cmdSig.split(' ')[0];
    const targets = [...keyed.keys()].filter((t) => /^swap:/.test(t) && t.endsWith(`>${prog}`) && shares(projectsOf(keyed.get(t)), projectsOf(group)));
    if (targets.length === 1) { keyed.get(targets[0]).push(...group); keyed.delete(k); }
  }

  // fuzzy stage on the rest
  let fuzzyIn = loose;
  if (fuzzyIn.length > CONFIG.MAX_FUZZY) fuzzyIn = [...fuzzyIn].sort((a, b) => b.confidence - a.confidence || cmpSig(a, b)).slice(0, CONFIG.MAX_FUZZY).sort(cmpSig);
  const fuzzy0 = agglomerate(fuzzyIn, idf);
  // rescue: fragments that cannot survive on their own join the closest viable cluster
  const viable = (g) => new Set(g.map((x) => `${x.agent}|${x.sessionId}`)).size >= CONFIG.MIN_SESSIONS && g.length >= 2;
  const fuzzy = fuzzy0.filter(viable);
  for (const frag of fuzzy0.filter((g) => !viable(g))) {
    let best = null, bv = -Infinity;
    for (const g of fuzzy) {
      let tot = 0, n = 0, veto = false;
      for (const a of frag) for (const b of g) { const v = sim(a, b, idf); if (v === -Infinity) { veto = true; break; } tot += v; n++; }
      if (veto || !n) continue;
      if (tot / n > bv) { bv = tot / n; best = g; }
    }
    if (best && bv >= CONFIG.T_RESCUE) best.push(...frag);
    else fuzzy.push(frag);
  }

  centroidMerge(fuzzy, idf);

  // stage 3: attach fuzzy clusters to keyed ones
  const keyedList = [...keyed.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const remaining = [];
  for (const fc of fuzzy) {
    let bestK = null, bv = -Infinity;
    for (const [k, g] of keyedList) {
      const text = g.filter((s) => s.type !== 'cmd_failure');
      if (!text.length) continue;
      let tot = 0, n = 0, veto = false;
      for (const a of fc) for (const b of text) { const v = sim(a, b, idf); if (v === -Infinity) { veto = true; break; } tot += v; n++; }
      if (veto || !n) continue;
      const avg = tot / n;
      if (avg > bv) { bv = avg; bestK = k; }
    }
    if (bestK && bv >= CONFIG.T_ATTACH) keyed.get(bestK).push(...fc);
    else remaining.push(fc);
  }

  const clusters = [];
  for (const [k, g] of keyed) clusters.push({ key: k, keyed: true, signals: g.sort(cmpSig) });
  for (const fc of remaining) {
    const m = medoidOf(fc, idf);
    clusters.push({ key: `fuzzy:${(m.tokens || []).slice(0, 6).join('-') || m.id}`, keyed: false, signals: fc.sort(cmpSig) });
  }
  for (const c of clusters) {
    // for swaps, the representative quote should name both sides ("use pnpm, not npm")
    const m = /^swap:(.+)>(.+)$/.exec(c.key);
    const both = m ? c.signals.filter((s) => s.type !== 'cmd_failure' && s.quote.length >= 12 && mentions(s.quote, m[1]) && mentions(s.quote, m[2])) : [];
    c.medoid = medoidOf(both.length ? both : c.signals, idf);
  }
  // disambiguate duplicate fuzzy keys deterministically
  const seenKeys = new Map();
  for (const c of clusters.sort((a, b) => cmpSig(a.signals[0], b.signals[0]))) {
    const n = seenKeys.get(c.key) || 0;
    seenKeys.set(c.key, n + 1);
    if (n) c.key = `${c.key}~${n + 1}`;
  }
  // conflicts
  const byKey = new Map(clusters.map((c) => [c.key, c]));
  for (const c of clusters) {
    const m = /^swap:(.+)>(.+)$/.exec(c.key);
    if (!m) continue;
    const o = byKey.get(`swap:${m[2]}>${m[1]}`);
    if (o && shares(projectsOf(c.signals), projectsOf(o.signals))) c.conflictsWith = o.key;
  }
  return clusters;
}

export function survives(c, minCount = CONFIG.MIN_COUNT) {
  const sessions = new Set(c.signals.map((s) => `${s.agent}|${s.sessionId}`)).size;
  const conf = c.signals.reduce((a, s) => a + s.confidence, 0);
  const nonRestated = c.signals.some((s) => s.type !== 'restated');
  return c.signals.length >= minCount && sessions >= CONFIG.MIN_SESSIONS && conf >= CONFIG.MIN_CONF_SUM - 1e-9 && nonRestated;
}

function mentions(text, entity) {
  const e = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w@/+-])${e}(?![\\w@/+-])`, 'i').test(text);
}
