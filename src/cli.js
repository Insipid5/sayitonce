// Command line interface. main(argv) -> exit code.
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { scan, VERSION, DEMO_DIR, AGENTS, projectDirFor } from './pipeline.js';
import { planApply, ApplyError } from './apply.js';
import { runCheck, renderCheckText } from './check.js';

const HELP = `sayitonce ${VERSION}: say it once, your agent remembers.

Finds the corrections you keep repeating to Claude Code, Codex and Gemini CLI
(from their local logs) and turns them into CLAUDE.md / AGENTS.md rules.
Local only: no LLM, no network, nothing leaves this machine.

Usage
  sayitonce [path...]           scan default log locations (or the given dirs/files)
  sayitonce apply [path...]     propose rules for this project as a diff (writes nothing)
  sayitonce check               lint CLAUDE.md / AGENTS.md in this repo (exit 1 on problems)

Examples
  npx sayitonce --demo                   try it on the bundled synthetic logs
  npx sayitonce                          scan ~/.claude, ~/.codex, ~/.gemini (last 90 days)
  npx sayitonce --since 30d --top 5      recent corrections only, top 5
  npx sayitonce --html report.html       write a shareable single-file report
  npx sayitonce apply                    show the CLAUDE.md diff for this project
  npx sayitonce apply --write            write it (backup saved as CLAUDE.md.sayitonce.bak)
  npx sayitonce check                    markers, secrets and CLAUDE.md / AGENTS.md drift

Options
  --demo                  use the bundled demo corpus (apply --demo only prints)
  --json                  print the report as JSON (notes go to stderr)
  --html <file>           write the HTML report
  --card <file.svg>       write the 1200x630 share card
  --markdown <file>       write the report as markdown (e.g. a GitHub step summary)
  --since <Nd|Nw|Nm|all>  time window (default 90d)
  --project <path>        only this project (repeatable)
  --agent <name>          claude, codex, gemini or cursor (repeatable; default all found)
  --min-count <n>         minimum repeats for a cluster (default 2)
  --top <n>               clusters shown in the terminal (default 10)
  --no-redact             do not mask secrets, emails and home paths
  --no-color              plain output (NO_COLOR is honoured too)
  -h, --help              this help
  -v, --version           print the version

apply options
  --write                 actually write (backs up the original first)
  --target <t>            claude, agents or both (default: the file that exists, else CLAUDE.md)
  --global                also write global rules (3+ projects) to ~/.claude/CLAUDE.md
  --hooks                 [experimental] add a Claude Code PreToolUse guard that blocks
                          commands you keep correcting (e.g. npm when you said pnpm)
  --include-covered       also write rules already present in your rule files
  --include-unfixed       also write "keeps failing" notes for commands with no known fix

check options
  --root <dir>            repo to check (default: current folder)
  --sync                  if CLAUDE.md and AGENTS.md carry different sayitonce rules,
                          show the diff that copies the newest block to the other file
  --write                 with --sync: write it (backup saved first)
  --json, --markdown <f>  as above
  Checks: sayitonce markers balanced and not duplicated; no secrets, emails or home
  paths (line numbers only, values never printed; add "sayitonce:ignore" to a line
  to accept it); CLAUDE.md and AGENTS.md in one folder carry the same rules.

Environment
  CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_HOME   override log roots
  SAYITONCE_NOW=<ISO date>                      pin the clock (reproducible output)

Exit codes: 0 ok (also when nothing is found), 1 runtime error or check problems, 2 bad usage.
`;

class UsageError extends Error {}

const BOOL = new Set(['demo', 'json', 'write', 'sync', 'global', 'hooks', 'include-covered', 'include-unfixed', 'no-redact', 'no-color', 'help', 'version', 'color', 'redact']);
const VALUE = new Set(['html', 'card', 'markdown', 'root', 'since', 'project', 'agent', 'min-count', 'top', 'target']);
const REPEAT = new Set(['project', 'agent']);
const SHORT = { h: 'help', v: 'version' };
const APPLY_ONLY = new Set(['write', 'global', 'hooks', 'include-covered', 'include-unfixed', 'target']);
const CHECK_OPTS = new Set(['_', 'project', 'agent', 'json', 'markdown', 'root', 'sync', 'write', 'no-color', 'color']);

export function parseArgs(argv) {
  const o = { _: [], project: [], agent: [] };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === '--') { o._.push(...argv.slice(i + 1)); break; }
    if (/^-[a-z]$/i.test(a)) {
      const name = SHORT[a.slice(1)];
      if (!name) throw new UsageError(`unknown option ${a}`);
      o[name] = true;
      continue;
    }
    if (a.startsWith('--')) {
      let val;
      const eq = a.indexOf('=');
      if (eq > 0) { val = a.slice(eq + 1); a = a.slice(0, eq); }
      const name = a.slice(2);
      if (BOOL.has(name)) {
        if (val !== undefined) throw new UsageError(`${a} takes no value`);
        o[name] = true;
      } else if (VALUE.has(name)) {
        if (val === undefined) {
          val = argv[++i];
          if (val === undefined || (val.startsWith('--') && val.length > 2)) throw new UsageError(`${a} needs a value`);
        }
        if (REPEAT.has(name)) o[name].push(val);
        else o[name] = val;
      } else {
        throw new UsageError(`unknown option ${a} (see --help)`);
      }
      continue;
    }
    o._.push(a);
  }
  return o;
}

function intOpt(v, name, min = 1) {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(String(v)) || Number(v) < min) throw new UsageError(`${name} must be a whole number >= ${min}`);
  return Number(v);
}

async function loadRenderers() {
  const r = {};
  for (const [k, file] of [['terminal', 'terminal.js'], ['html', 'html.js'], ['card', 'card.js']]) {
    try { r[k] = await import(`./report/${file}`); } catch { r[k] = null; }
  }
  return r;
}

function fallbackTerminal(report, { top = 10 } = {}) {
  const lines = [`sayitonce: ${report.stats.sessions} sessions, ${report.stats.projects} projects${report.demo ? ' [demo data]' : ''}`, ''];
  if (!report.clusters.length) lines.push('No repeated corrections found.');
  for (const c of report.clusters.slice(0, top)) {
    lines.push(`${String(c.count).padStart(3)}x  ${c.sessions} sessions  ${c.rule}${c.covered ? '  (already in your rules)' : ''}${c.oneOff ? '  (one-off fix, not a rule)' : ''}`);
    for (const q of c.quotes.slice(0, 2)) lines.push(`       "${q.text}"`);
  }
  lines.push('', 'Run: npx sayitonce apply');
  return `${lines.join('\n')}\n`;
}

// "~/.claude/projects" arrives unexpanded from quoted shells and CI inputs
function expandHome(p) {
  return p === '~' || /^~[\\/]/.test(p) ? join(homedir(), p.slice(1)) : p;
}

function useColor(o, stream) {
  if (o['no-color'] || process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return !!(stream && stream.isTTY);
}

function writeOut(file, content) {
  const p = resolve(file);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
  return p;
}

function paint(color) {
  const c = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: c('31'), green: c('32'), cyan: c('36'), dim: c('2'), bold: c('1') };
}

function colorDiff(diff, color) {
  if (!color) return diff;
  const p = paint(true);
  return diff.split('\n').map((l) => (l.startsWith('+++') || l.startsWith('---') ? p.bold(l) : l.startsWith('@@') ? p.cyan(l) : l.startsWith('+') ? p.green(l) : l.startsWith('-') ? p.red(l) : l)).join('\n');
}

export async function main(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const out = (s) => stdout.write(s);
  const err = (s) => stderr.write(s);
  let o;
  try {
    o = parseArgs(argv);
    if (o.help) { out(HELP); return 0; }
    if (o.version) { out(`${VERSION}\n`); return 0; }
    let cmd = 'scan';
    if (o._[0] === 'apply') { cmd = 'apply'; o._.shift(); }
    else if (o._[0] === 'check') { cmd = 'check'; o._.shift(); }
    else if (o._[0] === 'scan') o._.shift();
    else if (o._[0] === 'help') { out(HELP); return 0; }
    if (cmd === 'check') return await runCheckCmd(o, { out, err, stdout });
    for (const k of ['root', 'sync']) if (o[k]) throw new UsageError(`--${k} only works with "sayitonce check"`);
    if (cmd !== 'apply') for (const k of APPLY_ONLY) if (o[k]) throw new UsageError(`--${k} only works with "sayitonce apply"`);
    for (const a of o.agent) if (!AGENTS.includes(a)) throw new UsageError(`--agent must be one of ${AGENTS.join(', ')} (got "${a}")`);
    if (o.target && !['claude', 'agents', 'both'].includes(o.target)) throw new UsageError('--target must be claude, agents or both');
    const minCount = intOpt(o['min-count'], '--min-count', 1);
    const top = intOpt(o.top, '--top', 1) ?? 10;
    if (o.demo && !existsSync(DEMO_DIR)) throw new Error('demo corpus not found (fixtures/demo is missing from this install)');

    const scanOpts = {
      demo: !!o.demo, paths: o.demo ? [] : o._.map(expandHome), since: o.since ?? (o.demo ? 'all' : undefined),
      projects: cmd === 'apply' || o.demo ? undefined : o.project, agents: o.agent, minCount, redact: !o['no-redact'],
    };
    if (o.demo && o.project.length && cmd !== 'apply') scanOpts.projects = o.project;
    let report;
    try {
      report = await scan(scanOpts);
    } catch (e) {
      if (e.usage) throw new UsageError(e.message);
      throw e;
    }

    if (cmd === 'apply') return runApply(report, o, { out, err, stdout });

    if (o.json) {
      out(`${JSON.stringify(report, null, 2)}\n`);
      for (const n of report.stats.notes) err(`note: ${n}\n`);
    }
    const R = (o.html || o.card || !o.json) ? await loadRenderers() : {};
    if (o.markdown) {
      const md = await import('./report/markdown.js');
      const p = writeOut(o.markdown, md.renderMarkdown(report, { top, home: homedir() }));
      err(`Wrote ${p}\n`);
    }
    if (o.html) {
      if (!R.html) throw new Error('HTML renderer is not available in this build');
      const p = writeOut(o.html, R.html.renderHtml(report));
      err(`Wrote ${p}\n`);
    }
    if (o.card) {
      if (!R.card) throw new Error('card renderer is not available in this build');
      const p = writeOut(o.card, R.card.renderCard(report));
      err(`Wrote ${p}\n`);
    }
    if (!o.json) {
      const color = useColor(o, stdout);
      const width = stdout.columns || 80;
      const text = R.terminal ? R.terminal.renderTerminal(report, { color, top, width }) : fallbackTerminal(report, { top });
      out(text);
    }
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`sayitonce: ${e.message}\nRun "sayitonce --help" for usage.\n`); return 2; }
    if (e instanceof ApplyError) { err(`sayitonce: ${e.message}. Nothing was written.\n`); return 1; }
    err(`sayitonce: ${e && e.message ? e.message : e}\n`);
    if (process.env.SAYITONCE_DEBUG) err(`${e && e.stack}\n`);
    return 1;
  }
}

async function runCheckCmd(o, { out, err, stdout }) {
  for (const k of Object.keys(o)) {
    const set = Array.isArray(o[k]) ? o[k].length : o[k];
    if (set && !CHECK_OPTS.has(k)) throw new UsageError(`--${k} does not work with "sayitonce check"`);
  }
  if (o._.length) throw new UsageError(`check takes no paths (use --root <dir>), got "${o._[0]}"`);
  if (o.project.length || o.agent.length) throw new UsageError('check takes --root, not --project or --agent');
  if (o.write && !o.sync) throw new UsageError('--write with check needs --sync');
  const root = resolve(o.root || '.');
  if (!existsSync(root)) throw new UsageError(`--root ${o.root} does not exist`);
  const home = homedir();
  const res = runCheck(root, { home, sync: !!o.sync, write: !!o.write });
  if (o.markdown) {
    const { renderCheckMarkdown } = await import('./report/markdown.js');
    const p = writeOut(o.markdown, renderCheckMarkdown(res));
    err(`Wrote ${p}\n`);
  }
  if (o.json) out(`${JSON.stringify({ ...res, root: home && res.root.startsWith(home) ? `~${res.root.slice(home.length)}` : res.root }, null, 2)}\n`);
  else out(renderCheckText(res, { color: useColor(o, stdout) }));
  return res.ok ? 0 : 1;
}

function runApply(report, o, { out, err, stdout }) {
  const color = useColor(o, stdout);
  const p = paint(color);
  const home = homedir();
  let projectDir, projectPath;
  const demo = !!o.demo;
  if (demo) {
    // pick the requested demo project, or the one with the most corrections
    const counts = new Map();
    for (const c of report.clusters) for (const pr of c.projects) counts.set(pr.name, (counts.get(pr.name) || 0) + pr.count);
    const name = o.project[0] ? basename(o.project[0]) : [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    const sig = report._internal.signals.find((s) => basename(String(s.project)) === name);
    projectPath = sig ? sig.project : name;
    projectDir = (sig && projectDirFor(sig.project, true)) || join(DEMO_DIR, 'projects', name || 'demo');
  } else {
    projectDir = resolve(o.project[0] || '.');
    projectPath = projectDir;
  }
  const plan = planApply(report, {
    projectDir, projectPath, target: o.target, global: !!o.global, hooks: !!o.hooks, write: !!o.write && !demo,
    includeCovered: !!o['include-covered'], includeUnfixed: !!o['include-unfixed'], home, demo,
  });
  const nRules = plan.selected.project.length + plan.selected.global.length;
  if (o.json) {
    out(`${JSON.stringify({ project: demo ? basename(projectPath) : projectDir, rules: [...plan.selected.project, ...plan.selected.global].map((c) => ({ id: c.id, rule: c.rule, scope: c.scope, count: c.count, sessions: c.sessions })), changes: plan.changes.map((c) => ({ file: c.display, changed: c.before !== c.after, diff: c.diff })), written: plan.written }, null, 2)}\n`);
    return 0;
  }
  const where = demo ? `demo project ${basename(projectPath)}` : projectDir.replace(home, '~');
  if (!nRules && !plan.changes.some((c) => c.before !== c.after)) {
    out(`No new rules for ${where}.\n`);
    const covered = report.clusters.filter((c) => c.covered).length;
    if (covered) out(p.dim(`${covered} repeated correction(s) are already in your rules (use --include-covered to rewrite them).\n`));
    if (!report.clusters.length) out(p.dim('No repeated corrections were found in your logs.\n'));
    return 0;
  }
  const changed = plan.changes.filter((c) => c.before !== c.after);
  if (!changed.length) { out(`No changes. ${nRules} rule(s) for ${where} are already up to date.\n`); return 0; }
  out(`${p.bold(`${nRules} rule(s)`)} for ${where}:\n\n`);
  for (const c of changed) out(`${colorDiff(c.diff, color)}\n`);
  if (o.hooks) out(p.dim('Note: --hooks is experimental. The guard blocks matching Bash commands in Claude Code; set SAYITONCE_GUARD=off to bypass.\n'));
  if (demo) { out(p.dim('Demo mode: nothing is written. Run "npx sayitonce apply" inside your own project.\n')); return 0; }
  if (plan.written) {
    for (const c of changed) out(`${p.green('wrote')} ${c.display}${c.backup ? p.dim(` (backup: ${basename(c.backup)})`) : ''}\n`);
  } else {
    out(`Run again with ${p.bold('--write')} to apply.\n`);
  }
  return 0;
}
