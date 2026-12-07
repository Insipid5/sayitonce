// scan(opts) -> Report. The only thing the report layer consumes.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename, sep } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { CONFIG } from './cluster/config.js';
import { detectSession, userSentences } from './detect/signals.js';
import { detectCommandFailures } from './detect/commands.js';
import { buildIdf, clusterSignals, survives } from './cluster/cluster.js';
import { ruleFor, ruleQuality, headlinePhrase } from './rules/templates.js';
import { loadRules, coveredBy, ruleFilesFor } from './rules/dedupe.js';
import { scopeOf, projectName } from './rules/scope.js';
import { isCommandEntity } from './detect/lexicon.js';
import { redact as redactText, redactQuote, stripControls } from './redact.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');
export const DEMO_DIR = join(ROOT, 'fixtures', 'demo');
export const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
export const AGENTS = ['claude', 'codex', 'gemini', 'cursor'];

/** "90d" | "12w" | "6m" | "all" -> ISO or null. Throws on bad input. */
// Cluster keys built from message words could carry a password or a name; only
// entity keys (swap/prefer/avoid) are shown as they are, the rest are hashed.
function publicKey(k) {
  if (/^(?:swap|prefer|avoid):/.test(k)) return stripControls(k);
  const [base, n] = String(k).split('~');
  const kind = (/^([a-z]+):/.exec(base) || [])[1] || 'key';
  return `${kind}:${createHash('sha1').update(base).digest('hex').slice(0, 10)}${n ? '~' + n : ''}`;
}

export function parseSince(since, nowMs) {
  if (since == null || since === '') since = '90d';
  if (since === 'all') return null;
  const m = /^(\d+)\s*([dwmy])$/i.exec(String(since).trim());
  if (m) {
    const n = Number(m[1]);
    const days = { d: 1, w: 7, m: 30, y: 365 }[m[2].toLowerCase()] * n;
    return new Date(nowMs - days * 86400000).toISOString();
  }
  const t = Date.parse(since);
  if (!Number.isNaN(t)) return new Date(t).toISOString();
  const e = new Error(`--since: expected Nd, Nw, Nm, all or a date, got "${since}"`);
  e.usage = true;
  throw e;
}

export function resolveNow(opts = {}) {
  if (opts.now) return Date.parse(opts.now);
  if (process.env.SAYITONCE_NOW) {
    const t = Date.parse(process.env.SAYITONCE_NOW);
    if (!Number.isNaN(t)) return t;
  }
  if (opts.demo) {
    try {
      const exp = JSON.parse(readFileSync(join(DEMO_DIR, 'expected.json'), 'utf8'));
      if (exp.now) return Date.parse(exp.now);
    } catch { /* fall through */ }
    return Date.parse('2026-12-01T00:00:00.000Z');
  }
  return Date.now();
}

export function defaultRoots(env = process.env, home = homedir()) {
  return {
    claude: env.CLAUDE_CONFIG_DIR || join(home, '.claude'),
    codex: env.CODEX_HOME || join(home, '.codex'),
    gemini: env.GEMINI_HOME || join(home, '.gemini'),
    cursor: undefined,
  };
}

function demoRoots() {
  return { claude: join(DEMO_DIR, 'claude'), codex: join(DEMO_DIR, 'codex'), gemini: join(DEMO_DIR, 'gemini'), cursor: null };
}

async function loadParsers() {
  return import('./parsers/index.js');
}

/** Gather sessions from all sources. Returns {sessions, skipped, notes} */
export async function collectSessions(opts, ctx) {
  if (opts.sessions) return { sessions: opts.sessions, skipped: 0, notes: [] };
  const P = await loadParsers();
  const agents = opts.agents && opts.agents.length ? opts.agents : undefined;
  const stats = P.newStats ? P.newStats() : { skipped: 0, notes: [], agents: {} };
  const sessions = [];
  const base = { agents, since: ctx.since, now: new Date(ctx.now).toISOString(), stats, home: ctx.home };
  let it;
  if (opts.demo) it = P.parseAll({ ...base, roots: demoRoots(), paths: undefined });
  else if (opts.paths && opts.paths.length) it = P.parseAll({ ...base, paths: opts.paths.map((p) => resolve(p)) });
  else it = P.parseAll({ ...base, roots: opts.roots });
  for await (const s of it) if (s && Array.isArray(s.events)) sessions.push(s);
  return { sessions, skipped: stats.skipped || 0, notes: stats.notes || [] };
}

function sessKey(s) { return `${s.agent}|${s.sessionId}`; }

function inProjects(project, projects) {
  if (!projects || !projects.length) return true;
  if (!project) return false;
  const p = String(project).replace(/[\\/]+$/, '');
  return projects.some((q) => {
    const r = resolve(q).replace(/[\\/]+$/, '');
    return p === r || p.startsWith(r + sep) || p.startsWith(r + '/') || basename(p) === q;
  });
}

const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Find the directory holding a project's rule files (real path, or the demo stand-in). */
export function projectDirFor(project, demo) {
  if (!project || /^gemini:/.test(project)) return null;
  if (demo) {
    const d = join(DEMO_DIR, 'projects', projectName(project));
    return existsSync(d) ? d : null;
  }
  return existsSync(project) ? project : null;
}

/**
 * Run the whole pipeline.
 * opts: {paths, demo, since, projects, agents, minCount, redact, now, home, sessions}
 */
export async function scan(opts = {}) {
  const nowMs = resolveNow(opts);
  const home = opts.home || homedir();
  const since = parseSince(opts.since, nowMs);
  const minCount = opts.minCount || CONFIG.MIN_COUNT;
  const doRedact = opts.redact !== false;
  const ctx = { now: nowMs, since, home, projects: opts.projects };
  const { sessions: raw, skipped, notes } = await collectSessions(opts, ctx);

  // deterministic order + global uid dedupe (resumed sessions copy earlier lines)
  const sessions = raw
    .filter((s) => inProjects(s.project, opts.projects))
    .sort((a, b) => (a.startedAt || '').localeCompare(b.startedAt || '') || sessKey(a).localeCompare(sessKey(b)) || (a.file || '').localeCompare(b.file || ''));
  const seenUid = new Set();
  const sinceMs = since ? Date.parse(since) : -Infinity;
  const untilMs = nowMs;
  const kept = [];
  for (const s of sessions) {
    const events = [];
    for (const ev of s.events || []) {
      if (ev.uid) {
        if (seenUid.has(ev.uid)) continue;
        seenUid.add(ev.uid);
      }
      if (ev.ts) { const t = Date.parse(ev.ts); if (t < sinceMs || t > untilMs + 86400000) continue; }
      events.push(ev);
    }
    if (events.length) kept.push({ ...s, events });
  }
  // merge sessions that share agent+sessionId (resume files)
  const bySess = new Map();
  for (const s of kept) {
    const k = sessKey(s);
    if (!bySess.has(k)) bySess.set(k, { ...s, events: [...s.events] });
    else bySess.get(k).events.push(...s.events);
  }
  const sessList = [...bySess.values()];

  const signals = [];
  const sentences = [];
  let userMessages = 0;
  const agentStats = {};
  for (const s of sessList) {
    const a = (agentStats[s.agent] ||= { sessions: 0, signals: 0 });
    a.sessions++;
    for (const ev of s.events) if (ev.kind === 'user') userMessages++;
    const sig = detectSession(s).concat(detectCommandFailures(s));
    a.signals += sig.length;
    signals.push(...sig);
    sentences.push(...userSentences(s));
  }
  const idf = buildIdf(sentences);
  const rawClusters = clusterSignals(signals, idf);
  const live = rawClusters.filter((c) => survives(c, minCount));

  // per-project rule files (dedupe)
  const ruleCache = new Map();
  const rulesForProjects = (paths) => {
    const files = new Set();
    for (const p of paths) {
      const d = projectDirFor(p, opts.demo);
      if (d) for (const f of ruleFilesFor(d, null)) files.add(f);
    }
    if (!opts.demo && !opts.noGlobalRules) for (const f of ruleFilesFor(null, home)) files.add(f);
    if (opts.extraRuleFiles) for (const f of opts.extraRuleFiles) files.add(f);
    const k = [...files].sort().join('\n');
    if (!ruleCache.has(k)) ruleCache.set(k, loadRules([...files].sort()));
    return ruleCache.get(k);
  };

  const R = (t) => (doRedact ? redactText(t, { home }) : stripControls(t));
  const RQ = (t) => (doRedact ? redactQuote(t, { home, max: CONFIG.QUOTE_MAX_CHARS }) : stripControls(t).slice(0, CONFIG.QUOTE_MAX_CHARS));
  const PN = (p) => stripControls(projectName(p));

  const clusters = live.map((c) => {
    const m = /^swap:(.+)>(.+)$/.exec(c.key);
    const prefer = m ? m[1] : (/^prefer:(.+)$/.exec(c.key) || [])[1] || null;
    const avoid = m ? m[2] : (/^avoid:(.+)$/.exec(c.key) || [])[1] || null;
    const base = { ...c, prefer, avoid };
    // redact the quote before the rule is built, and the rule again afterwards
    const r = ruleFor(base, { redact: R });
    base.rule = R(r.rule);
    const quality = ruleQuality({ ...r, rule: base.rule }, base);
    const sessionsSet = new Set(c.signals.map((s) => sessKey(s)));
    const ts = c.signals.map((s) => s.ts).filter(Boolean).sort();
    const firstSeen = ts[0] || null;
    const lastSeen = ts[ts.length - 1] || null;
    const days = lastSeen ? Math.max(0, (nowMs - Date.parse(lastSeen)) / 86400000) : 365;
    const recency = Math.min(1, Math.max(CONFIG.RECENCY_MIN, 0.5 ** (days / CONFIG.RECENCY_HALF_LIFE_DAYS)));
    const avgConf = c.signals.reduce((a, s) => a + s.confidence, 0) / c.signals.length;
    const score = round(c.signals.length * Math.sqrt(sessionsSet.size) * recency * avgConf);
    const { scope, projects } = scopeOf(c.signals);
    const agents = {};
    const signalTypes = { explicit: 0, interrupt: 0, rejection: 0, restated: 0, cmd_failure: 0 };
    for (const s of c.signals) { agents[s.agent] = (agents[s.agent] || 0) + 1; signalTypes[s.type]++; }
    const cov = coveredBy(base, rulesForProjects(projects.map((p) => p.path)));
    // quotes: medoid first, then most recent others (human text before command lines)
    const others = c.signals.filter((s) => s !== c.medoid)
      .sort((a, b) => (a.type === 'cmd_failure') - (b.type === 'cmd_failure') || (b.ts || '').localeCompare(a.ts || '') || (a.id < b.id ? -1 : 1));
    const quoteSigs = [c.medoid, ...others].filter(Boolean).slice(0, 5);
    const hookable = !!(avoid && ((prefer && isCommandEntity(avoid)) || (!prefer && avoid === 'git push --force')));
    const out = {
      id: '', key: publicKey(c.key), kind: r.kind, rule: base.rule, template: r.template, prefer, avoid,
      count: c.signals.length, sessions: sessionsSet.size,
      projects: projects.map((p) => ({ name: PN(p.path), path: R(p.path || ''), count: p.count })),
      agents, signalTypes, firstSeen, lastSeen, score, scope, covered: !!cov,
    };
    if (cov) out.coveredBy = `${R(cov.file.startsWith(ROOT) ? cov.file.slice(ROOT.length + 1) : cov.file)}:${cov.line}`;
    if (r.unfixed) out.unfixed = true;
    if (!quality.ok) { out.oneOff = true; out.oneOffReason = quality.reason; }
    if (c.conflictsWith) out.conflictsWith = publicKey(c.conflictsWith);
    out.hookable = hookable && !out.oneOff;
    out.quotes = quoteSigs.map((s) => ({ text: RQ(s.quote), ts: s.ts, agent: s.agent, project: PN(s.project), ...(s.type === 'cmd_failure' ? { command: true } : {}) }));
    Object.defineProperty(out, '_signals', { value: c.signals, enumerable: false });
    return out;
  });
  // visible order: count, then sessions, then most recent; score stays in the JSON
  clusters.sort((a, b) => b.count - a.count || b.sessions - a.sessions || (b.lastSeen || '').localeCompare(a.lastSeen || '') || b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  clusters.forEach((c, i) => { c.id = `c${i + 1}`; });
  // conflictsWith -> cluster id
  const idByKey = new Map(clusters.map((c) => [c.key, c.id]));
  for (const c of clusters) if (c.conflictsWith) { const id = idByKey.get(c.conflictsWith); if (id) c.conflictsWith = id; else delete c.conflictsWith; }

  const lead = clusters.find((c) => !c.covered && !c.unfixed && !c.oneOff) || clusters.find((c) => !c.oneOff) || null;
  const headline = lead
    ? { text: `Your agent was told "${headlinePhrase(lead)}" ${lead.count} times across ${lead.sessions} sessions`, clusterId: lead.id }
    : { text: !sessList.length ? 'No agent sessions found.' : clusters.length ? `No rules to propose; ${clusters.length} repeated ${clusters.length === 1 ? 'fix needs' : 'fixes need'} your wording.` : 'No repeated corrections found. Your agent is listening.', clusterId: null };

  const projectsSeen = new Set(sessList.map((s) => s.project).filter(Boolean));
  for (const a of opts.agents && opts.agents.length ? opts.agents : []) if (!agentStats[a]) agentStats[a] = { sessions: 0, signals: 0 };
  const agentsSorted = {};
  for (const k of Object.keys(agentStats).sort()) agentsSorted[k] = agentStats[k];

  const report = {
    schema: 1,
    tool: { name: 'sayitonce', version: VERSION },
    generatedAt: new Date(nowMs).toISOString(),
    demo: !!opts.demo,
    range: { since, until: new Date(nowMs).toISOString() },
    stats: {
      sessions: sessList.length, projects: projectsSeen.size, userMessages, signals: signals.length,
      clusters: clusters.length, agents: agentsSorted, skipped, notes: notes.map((n) => R(n)),
    },
    headline,
    totals: {
      corrections: clusters.reduce((a, c) => a + c.count, 0),
      rulesProposed: clusters.filter((c) => !c.covered && !c.unfixed && !c.oneOff).length,
      oneOffs: clusters.filter((c) => c.oneOff).length,
      alreadyCovered: clusters.filter((c) => c.covered).length,
    },
    clusters,
  };
  Object.defineProperty(report, '_internal', { value: { signals, sessions: sessList, rawClusters, home, nowMs }, enumerable: false });
  return report;
}
