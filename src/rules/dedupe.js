// Is a cluster already covered by a rule the user wrote?
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG } from '../cluster/config.js';
import { features } from '../cluster/normalize.js';
import { canonEntity } from '../detect/lexicon.js';

export const START = '<!-- sayitonce:start -->';
export const END = '<!-- sayitonce:end -->';

export function stripBlock(text) {
  const s = text.indexOf(START);
  const e = text.indexOf(END);
  if (s >= 0 && e > s) return text.slice(0, s) + text.slice(e + END.length);
  return text;
}

export function ruleFilesFor(projectDir, home) {
  const files = [];
  if (projectDir) for (const f of ['CLAUDE.md', 'AGENTS.md', join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) files.push(join(projectDir, f));
  if (home) files.push(join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'CLAUDE.md'));
  return files;
}

/** Read rule lines from files. Returns [{file, line, text, tokens}] */
export function loadRules(files) {
  const out = [];
  for (const file of files) {
    if (!file || !existsSync(file)) continue;
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    stripBlock(text).split(/\r?\n/).forEach((raw, i) => {
      const t = raw.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim();
      if (!t || t.startsWith('#') || t.length < 4) return;
      out.push({ file, line: i + 1, text: t, lower: t.toLowerCase().replace(/[`'"]/g, ''), tokens: features(t).tokens });
    });
  }
  return out;
}

function jac(a, b) {
  if (!a.length || !b.length) return 0;
  const A = new Set(a), B = new Set(b);
  let i = 0;
  for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
}

function hasWord(lower, w) {
  const e = canonEntity(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w-])${e}(?![\\w-])`).test(lower);
}

/** Check a cluster ({prefer, avoid, rule, medoid}) against rules. Returns the covering rule or null. */
export function coveredBy(cluster, rules) {
  const ruleToks = features(cluster.rule.replace(/`/g, '')).tokens;
  const medToks = cluster.medoid ? cluster.medoid.tokens || [] : [];
  const sig = cluster.prefer || cluster.avoid ? null : signature(cluster.signals);
  for (const r of rules) {
    if (cluster.prefer && cluster.avoid && hasWord(r.lower, cluster.prefer) && hasWord(r.lower, cluster.avoid)) return r;
    if (cluster.prefer && hasWord(r.lower, cluster.prefer) && /\b(use|run|prefer|always)\b/.test(r.lower)) return r;
    if (!cluster.prefer && cluster.avoid && hasWord(r.lower, cluster.avoid) && /\b(never|not|no|avoid|don'?t)\b/.test(r.lower)) return r;
    if (Math.max(jac(ruleToks, r.tokens), jac(medToks, r.tokens)) >= CONFIG.COVERED_JACCARD) return r;
    if (sig && sig.top && r.tokens.includes(sig.top) && sig.others.some((t) => r.tokens.includes(t))
      && (!sig.neg || NEG_LINE.test(r.lower))) return r;
  }
  return null;
}

const NEG_LINE = /\b(no|not|never|don'?t|do not|avoid|without|stop)\b/;
const LIGHT = new Set(['not', 'use', 'make', 'do', 'get', 'keep', 'put', 'go', 'let', 'have', 'need', 'want', 'try', 'give', 'take']);

/** The words a cluster keeps coming back to: its most frequent token plus the other common ones. */
export function signature(signals) {
  const text = (signals || []).filter((s) => s.type !== 'cmd_failure' && s.tokens && s.tokens.length);
  if (text.length < 2) return null;
  const freq = new Map();
  for (const s of text) for (const t of new Set(s.tokens)) if (!LIGHT.has(t)) freq.set(t, (freq.get(t) || 0) + 1);
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (!ranked.length || ranked[0][1] / text.length < 0.5) return null;
  const neg = text.filter((s) => s.polarity === 'neg').length * 2 > text.length;
  return { top: ranked[0][0], others: ranked.slice(1).filter(([, n]) => n / text.length >= 1 / 3).map(([t]) => t), neg };
}
