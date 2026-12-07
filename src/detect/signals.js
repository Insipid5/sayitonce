// Detect correction signals in user messages and tool rejections.
import { CONFIG } from '../cluster/config.js';
import { ENTITY_RE_SRC, AMBIGUOUS, canonEntity, familyOf, findEntities, commandUses, STANDING, LIMIT, IMPERATIVE } from './lexicon.js';
import { cleanText, stripFillers, features } from '../cluster/normalize.js';

const E = `((?<![\\w@/+-])(?:\`[^\`\\n]{1,30}\`|${ENTITY_RE_SRC})(?![\\w@/+-]))`;
const EW = `((?<![\\w@/+-])(?:${ENTITY_RE_SRC})(?![\\w@/+-]))`; // lexicon only

const PREFER_VERB = `(?:use|using|run|running|switch to|go with|stick (?:to|with)|prefer|it is|we use|this (?:repo|project) uses?|with|via|just)`;
const SWAP_PATTERNS = [
  // use X not Y / use X instead of Y
  { re: new RegExp(`\\b(?:use|using|run|switch to|go with|stick (?:to|with)|prefer)\\s+${E}[^.\\n]{0,40}?(?:\\bnot\\b|\\binstead of\\b|\\brather than\\b|\\bnever\\b|\\bover\\b|\\bno\\b)\\s+(?:the\\s+|use\\s+|using\\s+)?${E}`, 'i'), p: 1, a: 2 },
  // not Y ... use X
  { re: new RegExp(`(?:\\bnot\\b|\\bdo not use\\b|\\bstop using\\b|\\bnever use\\b|\\bno\\b|\\bdo not run\\b|\\bnever run\\b|\\bstop running\\b|\\bquit using\\b|\\bwhy (?:are|did|do) you (?:use|using|run|running)\\b)\\s+${E}[^.\\n]{0,40}?\\b${PREFER_VERB}\\s+${E}`, 'i'), p: 2, a: 1 },
  // X, not Y / X instead of Y / X rather than Y
  { re: new RegExp(`${E},?\\s+(?:not|instead of|rather than|over|never)\\s+${E}`, 'i'), p: 1, a: 2 },
  // Y -> X
  { re: new RegExp(`${E}\\s*(?:->|=>|\\u2192)\\s*${E}`, 'i'), p: 2, a: 1 },
  // instead of Y, use X
  { re: new RegExp(`\\b(?:instead of|rather than)\\s+${E},?\\s+(?:just\\s+)?${PREFER_VERB}\\s+${E}`, 'i'), p: 2, a: 1 },
];

const PREFER_ONLY = new RegExp(`(?:\\b(?:use|using|it is|we use|switch to|stick (?:to|with)|go with|prefer|this is|this (?:repo|project) uses?)\\s+(?:only\\s+|a\\s+|an\\s+|the\\s+)?)${E}`, 'gi');
const AVOID_STRONG = new RegExp(`(?:\\b(?:do not use|stop using|never use|do not run|never run|stop running|quit using|instead of|rather than|not using|no more)\\s+(?:the\\s+)?)${E}`, 'gi');
const AVOID_WEAK = new RegExp(`(?:\\b(?:not|no|never|do not|stop|without|avoid)\\s+)${EW}`, 'gi');

const NEGATOR = /\b(no|not|never|do not|does not|did not|stop|quit|without|wrong|avoid)\b/;
const START_NEG = /^\s*(no|nope|nah|wrong|stop|wait|ugh)\b[,.!\s]/i;
const TOLD = /\bi (already |just )?(told|said|asked)\b|\bhow many times\b/i;
const AGAIN = /\b(again|once more)\b/i;
const DONT_START = /^(please )?(do not|never|stop|quit|no more|avoid)\s+[`\w]|\b(you do not need to|no need to|there is no need to|(can|could|will) you (please )?(stop|quit))\b/;
const DONT_MID = /[,;:]\s*(?:and |but |so |just )?(?:please )?(?:do not|never|stop|no more)\s+\w+/;
const INSTEAD = /\binstead\b|\bthat is (wrong|not (right|what i))\b|\bwhy (did|are|do) you\b|\bnot that\b/;
const RESTATED = /^(always|make sure|remember to|you (need|have) to|we (use|always|never))\b/;

const BENIGN = [
  /^\s*no,? (problem|worries|rush|need)\b/,
  /\bdo not worry\b/,
  /\bnever ?mind\b/,
  /^\s*no,? (that|it|this|you)( is| are) (fine|right|good|ok|okay|correct|perfect|great)\b/,
  /^\s*(no|nope),? (thanks|thank you)\b/,
  /^\s*(stop|kill|restart) (the|that|this) (server|process|container|watcher|build|job)\b/,
  /^\s*always (wondered|thought|been|liked|loved|felt|knew)\b/,
  /\bnever (knew|thought|heard|seen|realized|realised|noticed)\b/,
];
const RUN_AGAIN = /\b(run|try|do) (it|that|them|this) again\b/;
const LOG_LINE = /^\s*(at |\d{2}:\d{2}|Traceback|error[: ]|npm ERR)/i;

function stripText(text) {
  let t = String(text || '');
  t = t.replace(/```[\s\S]*?(```|$)/g, ' ');
  t = t.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n');
  return t;
}

export function looksLikeLog(text) {
  let n = 0;
  for (const line of String(text).split('\n')) if (LOG_LINE.test(line) && ++n >= 3) return true;
  return false;
}

export function splitSentences(text) {
  const parts = [];
  for (const line of text.split(/\n+/)) {
    for (const s of line.split(/(?<=[.!?])\s+(?=\S)/)) {
      const t = s.trim();
      if (t) parts.push(t);
    }
  }
  // fold content-free fragments ("No.", "Ugh!") into the next sentence
  const out = [];
  let carry = '';
  for (const p of parts) {
    const f = features(p);
    if (!f.tokens.length && !findEntities(p).length) { carry = carry ? `${carry} ${p}` : p; continue; }
    out.push(carry ? `${carry} ${p}` : p);
    carry = '';
  }
  if (carry) {
    if (out.length) out[out.length - 1] += ` ${carry}`;
    else out.push(carry);
  }
  return out;
}

const CUE_CLAUSE = /\b(do not|don'?t|dont|never|stop|quit|no more|avoid|instead)\b/i;
/** Put the clause holding the instruction first: "it's running already, don't start it" -> "don't start it, it's running already". */
export function cueFirst(raw) {
  const parts = String(raw).split(/(?<=[,;:])\s+|\s+-\s+/);
  if (parts.length < 2) return raw;
  const i = parts.findIndex((p) => CUE_CLAUSE.test(p));
  if (i <= 0) return raw;
  return [parts[i], ...parts.slice(0, i), ...parts.slice(i + 1)].join(' ');
}

function unq(s) { return canonEntity(String(s).replace(/`/g, '')); }

function validPair(p, a) {
  if (!p || !a || p === a) return false;
  const fp = familyOf(p), fa = familyOf(a);
  if (fp && fa) return fp === fa;
  return true; // at least one is a custom backticked token
}

/** Extract prefer/avoid entities from a (cleaned, lowercase) sentence. */
export function extractEntities(clean, recentCommands = []) {
  for (const { re, p, a } of SWAP_PATTERNS) {
    const m = re.exec(clean);
    if (m) {
      const pref = unq(m[p]), av = unq(m[a]);
      if (validPair(pref, av)) return { prefer: pref, avoid: av, how: 'swap' };
    }
  }
  let prefer = null, avoid = null;
  for (const m of clean.matchAll(AVOID_STRONG)) { const e = unq(m[1]); if (familyOf(e)) { avoid = e; break; } }
  if (!avoid) for (const m of clean.matchAll(AVOID_WEAK)) { const e = unq(m[1]); if (familyOf(e) && !AMBIGUOUS.has(e)) { avoid = e; break; } }
  for (const m of clean.matchAll(PREFER_ONLY)) {
    const e = unq(m[1]);
    if (familyOf(e) && e !== avoid && !(m[1].charAt(0) !== '`' && AMBIGUOUS.has(e) && !/\b(use|using|run)\s/.test(m[0]))) { prefer = e; break; }
  }
  if (prefer && avoid && !validPair(prefer, avoid)) prefer = null;
  if (prefer && avoid) return { prefer, avoid, how: 'swap' };
  // context inference: "we use pnpm here" right after `npm install`
  if (prefer && !avoid) {
    const fam = familyOf(prefer);
    for (const cmd of recentCommands) {
      for (const { entity } of findEntities(cmd)) {
        if (entity !== prefer && familyOf(entity) === fam && commandUses(cmd, entity)) return { prefer, avoid: entity, how: 'context' };
      }
    }
  }
  // bare mention right after a sibling command: "it's a pnpm workspace btw" after `npm install`
  if (!prefer && !avoid && clean.length <= 80 && !/\?\s*$/.test(clean)) {
    const ents = [...new Set(findEntities(clean).map((e) => e.entity))].filter((e) => !AMBIGUOUS.has(e) && familyOf(e) !== 'vcs');
    if (ents.length === 1 && recentCommands[0]) {
      const fam = familyOf(ents[0]);
      for (const { entity } of findEntities(recentCommands[0])) {
        if (entity !== ents[0] && familyOf(entity) === fam && commandUses(recentCommands[0], entity)) return { prefer: ents[0], avoid: entity, how: 'context' };
      }
    }
  }
  return { prefer, avoid, how: prefer || avoid ? 'single' : null };
}

/** Infer the avoided entity for an entity-less negative sentence from the command just run. */
function inferAvoidFromCommand(tokens, cmd) {
  if (!cmd) return null;
  for (const { entity } of findEntities(cmd)) {
    if (!commandUses(cmd, entity) && familyOf(entity) !== 'vcs') continue;
    if (familyOf(entity) === 'vcs' && !commandUses(cmd, entity)) continue;
    const words = entity.split(/[\s-]+/).filter((w) => w.length >= 4 && w !== 'with' && w !== 'lease');
    if (words.some((w) => tokens.includes(w))) return entity;
  }
  return null;
}

/**
 * Score one sentence. ctx: {first, isFirstUser, afterAgent, afterInterrupt, rejection, msgLen, recentCommands}
 * Returns null (benign or no cue) or a partial signal.
 */
export function scoreSentence(raw, ctx) {
  const clean = cleanText(raw);
  const core = stripFillers(clean);
  for (const re of BENIGN) if (re.test(clean) || re.test(core)) return null;
  const hasNeg = NEGATOR.test(clean);
  if (RUN_AGAIN.test(clean) && !hasNeg) return null;

  let conf = 0;
  const cues = [];
  if (ctx.first && START_NEG.test(raw.normalize('NFKC'))) { conf += CONFIG.W_START_NEGATOR; cues.push('startneg'); }
  if (TOLD.test(clean) || (AGAIN.test(clean) && hasNeg)) { conf += CONFIG.W_TOLD_AGAIN; cues.push('told'); }
  if (DONT_START.test(core) || DONT_START.test(clean) || DONT_MID.test(clean)) { conf += CONFIG.W_DONT; cues.push('dont'); }
  const ent = extractEntities(clean, ctx.recentCommands || []);
  if (ent.how === 'swap') { conf += CONFIG.W_SWAP; cues.push('swap'); }
  if (INSTEAD.test(clean)) { conf += CONFIG.W_INSTEAD; cues.push('instead'); }
  let restated = false;
  if (RESTATED.test(core) || RESTATED.test(clean)) { conf += CONFIG.W_RESTATED; restated = true; }
  if (ctx.rejection) { conf += CONFIG.W_REJECTION; cues.push('rejection'); }
  // standing preference: an instruction with "every time", "from now on", "in this repo", or a limit with a unit
  if ((STANDING.test(clean) || LIMIT.test(clean)) && (IMPERATIVE.test(core) || DONT_START.test(core) || cues.includes('dont')) && !/\?\s*$/.test(raw)) {
    conf += CONFIG.W_STANDING; cues.push('standing');
  }
  const ownCue = cues.length > 0;

  const f = features(cueFirst(raw));
  let { prefer, avoid } = ent;
  if (!avoid && !prefer && (hasNeg || ctx.rejection)) {
    avoid = inferAvoidFromCommand(f.tokens.concat(clean.split(/[^a-z0-9]+/)), (ctx.recentCommands || [])[0]);
  }
  if (avoid && (ctx.recentCommands || []).slice(0, 3).some((c) => commandUses(c, avoid) || (familyOf(avoid) === 'vcs' && c.toLowerCase().includes(avoid)))) {
    conf += CONFIG.W_AVOID_IN_CMD; cues.push('avoidcmd');
  }
  if (ent.how === 'context' && !cues.includes('swap')) cues.push('context');

  if (!ownCue && !restated && !cues.includes('context')) {
    // no correction cue at all: only an interrupt-led short message can still qualify
    if (!ctx.afterInterrupt) return null;
  }
  if (ctx.afterAgent) conf += CONFIG.W_AFTER_AGENT;
  if (ctx.afterInterrupt) conf += CONFIG.W_AFTER_INTERRUPT;
  if (ctx.msgLen <= CONFIG.SHORT_CHARS) conf += CONFIG.W_SHORT;
  if (/\?\s*$/.test(raw) && !hasNeg) conf += CONFIG.W_QUESTION;
  if (ctx.isFirstUser) conf += CONFIG.W_FIRST_MESSAGE;

  let type = ctx.rejection ? 'rejection' : ctx.afterInterrupt ? 'interrupt' : 'explicit';
  const onlyRestated = restated && !ownCue && !cues.includes('context') && !ctx.afterInterrupt;
  if (onlyRestated) type = 'restated';

  let polarity = 'none';
  if (prefer && avoid) polarity = 'swap';
  else if (avoid || (hasNeg && !prefer)) polarity = 'neg';
  else if (prefer) polarity = 'pos';

  conf = Math.round(conf * 1000) / 1000;
  const keep = conf >= CONFIG.KEEP_CONFIDENCE || (type === 'restated' && conf >= CONFIG.KEEP_RESTATED);
  if (!keep) return null;
  return { quote: raw, confidence: conf, polarity, prefer: prefer || undefined, avoid: avoid || undefined, type, tokens: f.tokens, ownCue, cues };
}

function jac(a, b) {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  let i = 0;
  for (const x of a) if (B.has(x)) i++;
  return i / (a.length + b.length - i);
}

/** Detect signals in one session. Returns Signal[] (without cmd_failure ones). */
export function detectSession(session) {
  const out = [];
  const evs = session.events || [];
  let userSeen = 0;
  const recentCmds = []; // most recent first
  let lastTool = null;
  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];
    if (ev.kind === 'tool_use') {
      lastTool = ev.tool || null;
      if (ev.tool && ev.tool.command) { recentCmds.unshift(String(ev.tool.command)); if (recentCmds.length > 3) recentCmds.pop(); }
      continue;
    }
    if (ev.kind !== 'user' && ev.kind !== 'rejection') continue;
    const isUser = ev.kind === 'user';
    const isFirstUser = isUser && userSeen === 0;
    if (isUser) userSeen++;
    const text = stripText(ev.text);
    if (!text.trim()) continue;
    if (text.length > CONFIG.MAX_MESSAGE_CHARS || looksLikeLog(text)) continue;
    // context from the preceding events
    let p = i - 1;
    const prevEv = evs[p];
    const afterAgent = !!prevEv && ['assistant', 'tool_use', 'tool_result', 'rejection'].includes(prevEv.kind);
    let afterInterrupt = false;
    for (let k = i - 1, n = 0; k >= 0 && n < 2; k--, n++) if (evs[k].kind === 'interrupt') { afterInterrupt = true; break; }
    const sentences = splitSentences(text);
    const cands = [];
    sentences.forEach((snt, idx) => {
      const r = scoreSentence(snt, {
        first: idx === 0, isFirstUser, afterAgent, afterInterrupt, rejection: !isUser,
        msgLen: text.trim().length, recentCommands: recentCmds,
      });
      if (r) cands.push({ ...r, idx });
    });
    if (!cands.length) continue;
    const groups = groupCandidates(cands);
    // message-level entities: "ugh, npm again. use pnpm please"
    const msgClean = cleanText(text);
    for (const g of groups) {
      if (g.prefer && !g.avoid) {
        const fam = familyOf(g.prefer);
        const other = findEntities(msgClean).map((e) => e.entity).find((e) => e !== g.prefer && familyOf(e) === fam && !AMBIGUOUS.has(e));
        if (other) g.avoid = other;
      }
      if (g.prefer && g.avoid && !validPair(g.prefer, g.avoid)) g.prefer = undefined;
      g.polarity = g.prefer && g.avoid ? 'swap' : g.avoid || g.polarity === 'neg' ? 'neg' : g.prefer ? 'pos' : g.polarity;
    }
    groups.forEach((k, j) => {
      out.push({
        id: `${ev.uid}#${j}`, uid: ev.uid, type: k.type, agent: session.agent, sessionId: session.sessionId,
        project: session.project, ts: ev.ts || null, quote: k.quote, confidence: k.confidence, polarity: k.polarity,
        prefer: k.prefer, avoid: k.avoid, tokens: k.tokens,
        prev: lastTool ? { tool: lastTool.name, command: lastTool.command } : undefined,
      });
    });
  }
  return out;
}

const STRONG = new Set(['dont', 'swap', 'instead', 'rejection']);
const TYPE_RANK = { rejection: 4, interrupt: 3, explicit: 2, restated: 1 };

/**
 * Merge the scored sentences of one message into at most MAX_SIGNALS_PER_MESSAGE signals.
 * Sentences stay separate only when they are clearly about different things.
 */
function groupCandidates(cands) {
  const groups = [];
  const content = (c) => c.tokens.filter((t) => t !== 'not');
  for (const c of cands) {
    const strong = c.cues.some((x) => STRONG.has(x)) && content(c).length >= 2;
    let target = groups[groups.length - 1];
    if (target && strong && groups.length < CONFIG.MAX_SIGNALS_PER_MESSAGE) {
      const distinct = groups.every((g) => g.strong && jac(content(g), content(c)) < 0.2
        && !((c.prefer || c.avoid) && [g.prefer, g.avoid].some((e) => e && (e === c.prefer || e === c.avoid))));
      if (distinct && !(c.prefer || c.avoid) === !(target.prefer || target.avoid)) target = null;
    }
    if (!target) {
      groups.push({ ...c, sentences: [c], strong });
      continue;
    }
    target.sentences.push(c);
    target.strong = target.strong || strong;
    target.confidence = Math.max(target.confidence, c.confidence);
    target.tokens = [...new Set(target.tokens.concat(c.tokens))];
    if (!target.prefer && c.prefer) target.prefer = c.prefer;
    if (!target.avoid && c.avoid) target.avoid = c.avoid;
    if (TYPE_RANK[c.type] > TYPE_RANK[target.type]) target.type = c.type;
    if (target.polarity === 'none' && c.polarity !== 'none') target.polarity = c.polarity;
  }
  for (const g of groups) g.quote = g.sentences.map((x) => x.quote).join(' ');
  return groups;
}

/** All user sentences of a session (for IDF). */
export function userSentences(session) {
  const out = [];
  for (const ev of session.events || []) {
    if (ev.kind !== 'user' && ev.kind !== 'rejection') continue;
    const text = stripText(ev.text);
    if (!text.trim() || text.length > CONFIG.MAX_MESSAGE_CHARS * 4) continue;
    for (const s of text.split(/(?<=[.!?])\s+|\n+/)) if (s.trim()) out.push(s);
  }
  return out;
}
