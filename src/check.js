// `sayitonce check`: lint the agent rules files in a repo.
//   markers   sayitonce:start / :end are balanced and appear once
//   sensitive no secrets, emails or home paths (line numbers only, never the value)
//   drift     CLAUDE.md and AGENTS.md in one folder carry the same sayitonce rules
//   sync      copy the newest block over the older one (dry run unless write)
import { readFileSync, readdirSync, statSync, existsSync, copyFileSync } from 'node:fs';
import { join, relative, sep, dirname, basename } from 'node:path';
import { START, END } from './rules/dedupe.js';
import { findSensitive } from './redact.js';
import { upsertBlock, unifiedDiff, writeAtomic } from './apply.js';

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', '__pycache__', 'venv', '.venv']);
const MAX_DEPTH = 8;
const IGNORE = 'sayitonce:ignore';

/** Rules files under root: CLAUDE.md, AGENTS.md, .claude/CLAUDE.md (any depth, skipping vendored and hidden folders). */
export function findRuleFiles(root) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (depth >= MAX_DEPTH || SKIP_DIRS.has(e.name)) continue;
        if (e.name.startsWith('.') && e.name !== '.claude') continue;
        walk(p, depth + 1);
      } else if (e.isFile() || e.isSymbolicLink()) {
        const inClaude = basename(dir) === '.claude';
        if (inClaude ? e.name === 'CLAUDE.md' : e.name === 'CLAUDE.md' || e.name === 'AGENTS.md') out.push(p);
      }
    }
  };
  walk(root, 0);
  return out;
}

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

function indexesOf(text, needle) {
  const out = [];
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) out.push(i);
  return out;
}

/** Marker problems for one file's text, plus the block when it is well formed. */
export function checkMarkers(text) {
  const s = indexesOf(text, START), e = indexesOf(text, END);
  const problems = [];
  if (s.length > 1) problems.push({ line: lineOf(text, s[1]), message: `start marker appears ${s.length} times` });
  if (e.length > 1) problems.push({ line: lineOf(text, e[1]), message: `end marker appears ${e.length} times` });
  if (s.length === 1 && !e.length) problems.push({ line: lineOf(text, s[0]), message: 'start marker has no end marker' });
  if (e.length === 1 && !s.length) problems.push({ line: lineOf(text, e[0]), message: 'end marker has no start marker' });
  if (s.length === 1 && e.length === 1 && e[0] < s[0]) problems.push({ line: lineOf(text, e[0]), message: 'end marker comes before start marker' });
  let block = null;
  if (!problems.length && s.length === 1) {
    const raw = text.slice(s[0], e[0] + END.length);
    block = { raw, line: lineOf(text, s[0]), rules: blockRules(raw), last: blockLast(raw) };
  }
  return { problems, block };
}

/** Normalised rule lines of a block: the "- rule" text without the count comment. */
export function blockRules(raw) {
  return raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function blockLast(raw) {
  const dates = [...raw.matchAll(/last (\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]).sort();
  return dates[dates.length - 1] || '';
}

/** Lines that look sensitive. Returns [{line, kinds}]; the value itself is never returned. */
export function checkSensitive(text, opts = {}) {
  const out = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (!l.trim() || l.includes(IGNORE)) return;
    const kinds = findSensitive(l, opts);
    if (kinds.length) out.push({ line: i + 1, kinds });
  });
  return out;
}

const KIND_MSG = { secret: 'looks like a secret (key, token or password)', email: 'contains an email address', 'home path': 'contains a home folder path' };

/**
 * Check every rules file under root.
 * opts: {home, sync, write}
 * Returns {root, files:[{file, rules|null}], problems:[{file, line, type, message}], sync:[{from, to, diff, written}], ok}
 */
export function runCheck(root, opts = {}) {
  const rel = (p) => relative(root, p).split(sep).join('/') || basename(p);
  const files = [];
  const problems = [];
  const info = new Map();
  for (const file of findRuleFiles(root)) {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) { problems.push({ file: rel(file), line: 0, type: 'unreadable', message: `cannot read (${e.code || e.message})` }); continue; }
    const { problems: mp, block } = checkMarkers(text);
    for (const p of mp) problems.push({ file: rel(file), line: p.line, type: 'markers', message: p.message });
    for (const s of checkSensitive(text, opts)) {
      for (const k of s.kinds) problems.push({ file: rel(file), line: s.line, type: k === 'secret' ? 'secret' : k === 'email' ? 'email' : 'home-path', message: KIND_MSG[k] });
    }
    files.push({ file: rel(file), rules: block ? block.rules.length : null });
    info.set(file, { text, block });
  }

  // drift: per folder, CLAUDE.md (or .claude/CLAUDE.md) against AGENTS.md
  const sync = [];
  const dirs = [...new Set([...info.keys()].filter((f) => basename(f) === 'AGENTS.md').map(dirname))];
  for (const dir of dirs) {
    const agents = join(dir, 'AGENTS.md');
    const claude = [join(dir, 'CLAUDE.md'), join(dir, '.claude', 'CLAUDE.md')].find((f) => info.get(f)?.block);
    const a = info.get(agents)?.block, c = claude && info.get(claude).block;
    if (!a || !c) continue;
    const onlyC = c.rules.filter((r) => !a.rules.includes(r)), onlyA = a.rules.filter((r) => !c.rules.includes(r));
    if (!onlyC.length && !onlyA.length) continue;
    const parts = [];
    if (onlyC.length) parts.push(`${onlyC.length} only in ${basename(claude)}`);
    if (onlyA.length) parts.push(`${onlyA.length} only in AGENTS.md`);
    const drift = { file: rel(agents), line: a.line, type: 'drift', message: `sayitonce rules differ from ${rel(claude)}: ${parts.join(', ')}`, onlyIn: { [rel(claude)]: onlyC, [rel(agents)]: onlyA } };
    if (opts.sync) {
      const [from, to] = newer(claude, agents, c, a) === claude ? [claude, agents] : [agents, claude];
      const before = info.get(to).text;
      const after = upsertBlock(before, info.get(from).block.raw);
      const item = { from: rel(from), to: rel(to), diff: unifiedDiff(before, after, `a/${rel(to)}`, `b/${rel(to)}`), written: false };
      if (opts.write) {
        const bak = `${to}.sayitonce.bak`;
        if (!existsSync(bak)) copyFileSync(to, bak);
        writeAtomic(to, after);
        item.written = true;
        const fe = files.find((f) => f.file === rel(to));
        if (fe) fe.rules = info.get(from).block.rules.length;
      }
      sync.push(item);
      if (item.written) continue;
    }
    problems.push(drift);
  }
  problems.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line));
  return { root, files, problems, sync, ok: problems.length === 0 };
}

// The newer block wins: latest "last YYYY-MM-DD" date, then file mtime, then more rules, then CLAUDE.md.
function newer(cf, af, c, a) {
  if (c.last !== a.last) return c.last > a.last ? cf : af;
  const mt = (f) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
  if (mt(cf) !== mt(af)) return mt(cf) > mt(af) ? cf : af;
  if (c.rules.length !== a.rules.length) return c.rules.length > a.rules.length ? cf : af;
  return cf;
}

/** Plain-text result for the terminal. */
export function renderCheckText(res, { color = false } = {}) {
  const c = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const red = c('31'), green = c('32'), dim = c('2'), bold = c('1');
  const out = [];
  if (!res.files.length) {
    out.push('sayitonce check: no CLAUDE.md or AGENTS.md found.');
    return `${out.join('\n')}\n`;
  }
  out.push(`${bold('sayitonce check')} ${dim(`· ${res.files.length} rules file${res.files.length === 1 ? '' : 's'}`)}`);
  const bad = new Set(res.problems.map((p) => p.file));
  for (const f of res.files) out.push(`  ${bad.has(f.file) ? red('x') : green('ok')}  ${f.file}${f.rules === null ? '' : dim(` (${f.rules} sayitonce rule${f.rules === 1 ? '' : 's'})`)}`);
  for (const s of res.sync) {
    out.push('', `${s.written ? green('synced') : 'sync'} ${s.from} -> ${s.to}`);
    if (!s.written) out.push(s.diff.trimEnd());
  }
  if (res.problems.length) {
    out.push('');
    for (const p of res.problems) out.push(`  ${p.file}${p.line ? `:${p.line}` : ''}  ${red(p.type)}  ${p.message}`);
    out.push('', `${res.problems.length} problem${res.problems.length === 1 ? '' : 's'}.`);
    if (res.problems.some((p) => p.type === 'drift')) out.push(dim(res.sync.length ? 'Run again with --sync --write to apply.' : 'Fix drift with: sayitonce check --sync'));
    if (res.problems.some((p) => ['secret', 'email', 'home-path'].includes(p.type))) out.push(dim(`Values are not shown. Add "${IGNORE}" to a line to accept it.`));
  } else {
    out.push('', green('No problems.'));
  }
  return `${out.join('\n')}\n`;
}
