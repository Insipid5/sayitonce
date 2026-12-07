// Regression tests for the launch-review findings (redaction in rules, control
// characters, marker text, one-off fixes, casing, sort order, guard prefixes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact } from '../src/redact.js';
import { ruleFor, ruleQuality } from '../src/rules/templates.js';
import { buildBlock, upsertBlock, planApply, ruleLine } from '../src/apply.js';
import { guardPattern, guardRules } from '../src/hooks.js';
import { features } from '../src/cluster/normalize.js';
import { renderTerminal } from '../src/report/terminal.js';
import { escapeProjectDir } from '../src/parsers/claude.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'sayitonce.js');

// ---- helpers: a Claude Code log root where every message is said in 3 sessions ----
function corpus(messages, { sessions = 3, project } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sio-rev-'));
  const proj = project || mkdtempSync(join(tmpdir(), 'sio-proj-'));
  const dir = join(root, 'claude', 'projects', escapeProjectDir(proj));
  mkdirSync(dir, { recursive: true });
  for (let s = 0; s < sessions; s++) {
    const lines = [];
    let t = Date.parse('2026-11-01T10:00:00Z') + s * 86400000;
    const ev = (type, content) => {
      t += 60000;
      lines.push(JSON.stringify({ sessionId: `rev${s}`, cwd: proj, timestamp: new Date(t).toISOString(), uuid: `rev${s}-${lines.length}`, type, message: { role: type, content } }));
    };
    ev('user', 'Please work on the next task in this repo');
    messages.forEach((m, i) => {
      ev('assistant', [{ type: 'text', text: `Working on step ${i}.` }]);
      ev('user', m);
    });
    writeFileSync(join(dir, `rev${s}.jsonl`), lines.join('\n') + '\n');
  }
  return { logs: join(root, 'claude'), proj };
}

function run(args, cwd = ROOT) {
  const home = mkdtempSync(join(tmpdir(), 'sio-home-'));
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', SAYITONCE_NOW: '2026-12-01T00:00:00.000Z', CLAUDE_CONFIG_DIR: join(home, 'none'), CODEX_HOME: join(home, 'none'), GEMINI_HOME: join(home, 'none') },
  });
}

const SECRETS = {
  aws: 'wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY',
  stripe: ['sk', 'live', '51HxQzT8aBcDeFgHiJkLmNoPq'].join('_') /* split so push protection does not flag a fake */,
  google: 'AIza' + 'SyD4x9Kq2LmN7pQ1rS3tU5vW8yZ0aB2cD4e',
  gitlab: ['glpat', 'x7Yq2Lm9Np4Rs8Tv1Wz3'].join('-'),
  slack: 'https://hooks.' + 'slack.com/services/T0AB12CD/B0EF34GH/abcDEF123ghiJKL456',
  pass: 'hunter2xyz',
  user: 'janeroe',
};

const ADVERSARIAL = [
  `No, stop using AWS secret ${SECRETS.aws} in scripts`,
  `don't hardcode ${SECRETS.stripe} in the config`,
  `never paste the key ${SECRETS.google} into the frontend`,
  `stop committing ${SECRETS.gitlab} to the repo`,
  `don't post to ${SECRETS.slack} from tests`,
  `don't use the password ${SECRETS.pass} for the staging db`,
  'never write to /mnt/c/Users/janeroe/secrets from the build',
  'never write to C:\\Users\\JaneRoe\\secrets during tests',
  'stop editing /home/janeroe/notes/todo.txt please',
];

test('planted secrets never appear in terminal, JSON, HTML, card or the apply diff', () => {
  const { logs, proj } = corpus(ADVERSARIAL);
  const out = mkdtempSync(join(tmpdir(), 'sio-out-'));
  const json = run([logs, '--since', 'all', '--json']);
  assert.equal(json.status, 0, json.stderr);
  const rep = JSON.parse(json.stdout);
  assert.ok(rep.clusters.length >= 6, `expected the corrections to cluster, got ${rep.clusters.length}`);
  const term = run([logs, '--since', 'all', '--top', '50', '--html', join(out, 'r.html'), '--card', join(out, 'c.svg')]);
  assert.equal(term.status, 0, term.stderr);
  const apply = run(['apply', logs, '--since', 'all', '--project', proj]);
  assert.equal(apply.status, 0, apply.stderr);
  const texts = {
    json: json.stdout, terminal: term.stdout, html: readFileSync(join(out, 'r.html'), 'utf8'),
    card: readFileSync(join(out, 'c.svg'), 'utf8'), apply: apply.stdout,
  };
  for (const [where, text] of Object.entries(texts)) {
    const low = text.toLowerCase();
    for (const [name, secret] of Object.entries(SECRETS)) {
      assert.ok(!low.includes(secret.toLowerCase()), `${name} leaked into ${where}`);
    }
    assert.ok(!/hunter2/i.test(text), `password leaked into ${where}`);
  }
  // a masked substring in a quote must not come back in the rule
  for (const c of rep.clusters) {
    assert.ok(!/janeroe|wjalr|sk_live|aiza|glpat|hooks\.slack/i.test(c.rule), c.rule);
  }
});

test('redaction: common key formats and prose passwords', () => {
  for (const [k, v] of Object.entries(SECRETS)) {
    if (k === 'user' || k === 'pass') continue; // a bare word cannot be told apart from prose
    assert.ok(!redact(`x ${v} y`).includes(v), k);
  }
  assert.equal(redact('the password hunter2 again'), 'the password <redacted> again');
  assert.equal(redact('see /mnt/c/Users/janeroe/x'), 'see ~/x');
  assert.ok(!redact('npm_abcdefghijklmnopqrstuvwxyz0123456789').includes('npm_a'));
  assert.ok(!redact('rk_live_abcdefgh12345678').includes('rk_live_a'));
  // plain words and short paths survive
  assert.equal(redact('never edit src/components/ui directly'), 'never edit src/components/ui directly');
});

test('control characters and ANSI escapes are stripped from log text', () => {
  const hostile = 'stop \x1b]0;pwned\x07printing \x1b[2Jdebug logs\nto stdout\x00\x9b31m';
  const s = redact(hostile);
  assert.ok(!/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(s), JSON.stringify(s));
  assert.ok(!s.includes('\n'));
  const { logs } = corpus(['stop \x1b]0;pwned\x07printing \x1b[2Jdebug logs to stdout']);
  for (const args of [[logs, '--since', 'all'], [logs, '--since', 'all', '--no-redact'], [logs, '--since', 'all', '--json']]) {
    const r = run(args);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!/[\x1b\x07\x9b]/.test(r.stdout), `escape bytes in output of ${args.join(' ')}`);
  }
});

test('marker or comment text in a rule cannot break the block', () => {
  const c = { rule: 'Never remove the header <!-- sayitonce:end --> or <!-- sayitonce:start -->\nnow -->', count: 3, sessions: 2, lastSeen: '2026-11-01' };
  const line = ruleLine(c);
  assert.ok(!/sayitonce:(start|end)/.test(line.replace(/<!-- 3x.*$/, '')), line);
  assert.equal((line.match(/<!--/g) || []).length, 1);
  assert.equal((line.match(/-->/g) || []).length, 1);
  assert.ok(!line.includes('\n'));
  const once = upsertBlock('# Rules\n', buildBlock([c]));
  const twice = upsertBlock(once, buildBlock([c])); // used to throw "unbalanced sayitonce markers"
  assert.equal(once, twice);
});

const EVERYDAY = [
  'Stop the dev server and restart it with NODE_ENV=production',
  'That is wrong, the total should be 42 not 40.',
  'I think the bug is in the reducer, not the selector.',
  'Why did you do that? I said to leave README.md alone.',
  "Don't forget to update the changelog when you are done.",
  'no, revert commit 3f9a2c1d and try again',
  "don't do that",
];

test('everyday messages are kept out of apply as one-off fixes', () => {
  const { logs, proj } = corpus(EVERYDAY);
  const r = run([logs, '--since', 'all', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const rep = JSON.parse(r.stdout);
  const byQuote = (s) => rep.clusters.find((c) => c.quotes.some((q) => q.text.includes(s)));
  assert.ok(rep.clusters.filter((c) => c.oneOff).length >= 4, 'the everyday corpus should form one-off clusters');
  for (const s of ['dev server and restart', 'should be 42', 'bug is in the reducer', 'Why did you do that', '3f9a2c1d', "don't do that"]) {
    const c = byQuote(s);
    if (c) assert.ok(c.oneOff, `"${s}" became a rule: ${c.rule}`);
  }
  const ch = byQuote('changelog');
  if (ch) {
    assert.equal(ch.rule, 'Always update the changelog when you are done.');
    assert.ok(!ch.oneOff);
  }
  const ap = run(['apply', logs, '--since', 'all', '--project', proj]);
  assert.equal(ap.status, 0, ap.stderr);
  for (const bad of ['dev server and restart', '42', 'reducer', 'Why did you', '3f9a2c1d', 'Never do that']) {
    assert.ok(!ap.stdout.includes(bad), `apply proposed "${bad}":\n${ap.stdout}`);
  }
  const term = run([logs, '--since', 'all']);
  assert.match(term.stdout, /One-off fixes, not rules/);
});

const sig = (quote) => ({ id: quote, type: 'explicit', quote, tokens: features(quote).tokens });
const cl = (q, extra = {}) => ({ signals: [sig(q)], medoid: sig(q), ...extra });

test('rule quality gate', () => {
  const q = (quote, extra) => { const c = cl(quote, extra); return ruleQuality(ruleFor(c), c); };
  assert.ok(q('stop adding comments to every function').ok);
  assert.ok(q("don't force push").ok);
  assert.ok(q('always run the linter before you commit').ok);
  assert.ok(q('never use node 18 here, use node 20').ok, 'versions are fine');
  assert.ok(!q("don't touch line 88").ok);
  assert.ok(!q('never call it with').ok);
  assert.ok(!q('why did you delete the tests?').ok);
  assert.ok(!q("don't implement anything, just give me a list of rules").ok, 'task request');
  assert.ok(!q('dont implement anything just give me a set of rules for now').ok, 'task request');
  assert.ok(!q('the header must stay sticky').ok, 'freeform needs the user to word it');
  assert.ok(ruleQuality({ rule: 'Use `pnpm`, not `npm`.', kind: 'swap' }).ok);
});

test('Never/Always rules keep the original casing', () => {
  assert.equal(ruleFor(cl("don't edit src/components/UI/Button.tsx by hand")).rule, 'Never edit src/components/UI/Button.tsx by hand.');
  assert.equal(ruleFor(cl('Always call Jane Roe before deploying')).rule, 'Always call Jane Roe before deploying.');
  assert.equal(ruleFor(cl('Stop adding comments to every function')).rule, 'Do not add comments to every function.');
  assert.equal(ruleFor(cl('stop pinging the API in a loop')).rule, 'Never ping the API in a loop.');
});

test('rule text is built from the redacted quote', () => {
  const c = cl(`No, stop using AWS secret ${SECRETS.aws} in scripts`);
  const r = ruleFor(c, { redact });
  assert.ok(!r.rule.toLowerCase().includes('wjalr'), r.rule);
  assert.match(r.rule, /<redacted>/);
  assert.equal(ruleQuality(r, c).ok, false);
});

test('visible order is count, then sessions, then recency', () => {
  const r = run(['--demo', '--json']);
  const rep = JSON.parse(r.stdout);
  const cs = rep.clusters;
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i];
    assert.ok(a.count > b.count || (a.count === b.count && (a.sessions > b.sessions || (a.sessions === b.sessions && (a.lastSeen || '') >= (b.lastSeen || '')))), `${a.id} before ${b.id}`);
    assert.equal(typeof a.score, 'number');
  }
});

test('demo footer points at apply --demo; singular counts read right', () => {
  const r = run(['--demo']);
  assert.match(r.stdout, /Run: npx sayitonce apply --demo/);
  const s = renderTerminal({ stats: { sessions: 1, projects: 1, userMessages: 1, agents: {} }, clusters: [] }, { color: false });
  assert.match(s, /1 session, 1 project, 1 message/);
});

test('apply keeps the first backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-bak-'));
  const f = join(dir, 'CLAUDE.md');
  writeFileSync(f, '# original\n');
  const mk = (rule) => ({ clusters: [{ id: 'c1', rule, count: 2, sessions: 2, scope: 'project', projects: [{ name: 'x' }], lastSeen: '2026-11-01' }] });
  const opts = { projectDir: dir, projectPath: dir, write: true, demo: true };
  planApply(mk('Never do A thing.'), { ...opts, projectPath: 'x' });
  planApply(mk('Never do B thing.'), { ...opts, projectPath: 'x' });
  assert.equal(readFileSync(`${f}.sayitonce.bak`, 'utf8'), '# original\n');
  assert.ok(existsSync(f));
});

test('guard: env prefixes and shell keywords cannot bypass it; message has one full stop', () => {
  const re = new RegExp(guardPattern('npm'));
  for (const cmd of ['FOO=1 npm install', 'time npm ci', 'if true; then npm i; fi', 'env CI=1 npm test', 'npm install', 'cd x && npm i']) assert.ok(re.test(cmd), cmd);
  for (const cmd of ['pnpm install', 'npx foo', 'echo npm']) assert.ok(!re.test(cmd), cmd);
  const [g] = guardRules([{ hookable: true, avoid: 'git push --force', rule: 'Never force-push.', count: 4 }]);
  assert.ok(!g.message.includes('..') && !/force-push\. \(/.test(g.message), g.message);
});
