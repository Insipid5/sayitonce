// Regression tests for the round-2 launch review: Windows-safe log dirs, env-style and
// CLI-flag secrets, pointing-word one-offs, generic-noun merges, standing preferences
// and the gerund stemmer. Fake secrets are assembled at runtime so no literal in this
// file looks like a real provider token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact } from '../src/redact.js';
import { ruleFor, ruleQuality } from '../src/rules/templates.js';
import { features } from '../src/cluster/normalize.js';
import { escapeProjectDir } from '../src/parsers/claude.js';
import { scoreSentence } from '../src/detect/signals.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'sayitonce.js');
const J = (...p) => p.join('');

function corpus(messages, { sessions = 3 } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sio-r2-'));
  const proj = mkdtempSync(join(tmpdir(), 'sio-r2p-'));
  const dir = join(root, 'claude', 'projects', escapeProjectDir(proj));
  mkdirSync(dir, { recursive: true });
  for (let s = 0; s < sessions; s++) {
    const lines = [];
    let t = Date.parse('2026-11-01T10:00:00Z') + s * 86400000;
    const ev = (type, content) => {
      t += 60000;
      lines.push(JSON.stringify({ sessionId: `r2s${s}`, cwd: proj, timestamp: new Date(t).toISOString(), uuid: `r2s${s}-${lines.length}`, type, message: { role: type, content } }));
    };
    ev('user', 'Please work on the next task in this repo');
    messages.forEach((m, i) => {
      ev('assistant', [{ type: 'text', text: `Working on step ${i}.` }]);
      ev('user', m);
    });
    writeFileSync(join(dir, `r2s${s}.jsonl`), lines.join('\n') + '\n');
  }
  return { logs: join(root, 'claude'), proj };
}

function run(args) {
  const home = mkdtempSync(join(tmpdir(), 'sio-r2h-'));
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', SAYITONCE_NOW: '2026-12-01T00:00:00.000Z', CLAUDE_CONFIG_DIR: join(home, 'none'), CODEX_HOME: join(home, 'none'), GEMINI_HOME: join(home, 'none') },
  });
}

test('project dir escaping removes the Windows drive colon', () => {
  const name = escapeProjectDir('C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\sio-proj-x');
  assert.ok(!/[:\\/~]/.test(name), name);
  assert.equal(escapeProjectDir('/home/me/app'), '-home-me-app');
});

// value fragments only; each test string is joined at runtime
const V = {
  pg: J('Zq7pg', 'SecretPw'), db: J('Tr0ub4', 'dorPw'), pk: J('privKey', 'Val9981'), cred: J('Cred', 'Val4455'),
  sid: J('AC', '0123456789abcdef', '0123456789abcdef'), hex: J('9f8e7d6c5b4a3921', '00112233aabbccdd'),
  my: J('Root', 'Pw991'), basic: J('YWRtaW46', 'c2VjcmV0MQ'), tok: J('tokVal', '7788'), key: J('apiVal', '6655'),
};
const LEAKY = [
  J('Never export PG', 'PASSWORD=', V.pg, ' in the scripts.'),
  J('Never put DB_', 'PASS=', V.db, ' in docker compose.'),
  J('Never log PRIVATE_', 'KEY=', V.pk, ' to the console.'),
  J('Never use CRED', 'ENTIALS=', V.cred, ' in the makefile.'),
  J('stop hardcoding the account ', 'SID ', V.sid, ' in tests'),
  J("don't paste the datadog key ", V.hex, ' into the dashboard config'),
  J('never run mysql -u root -p', V.my, ' against prod'),
  J('stop running curl -u admin:', V.basic, ' against the staging api'),
  J('never pass --tok', 'en ', V.tok, ' on the command line'),
  J("don't call the cli with --api-", 'key=', V.key, ' in scripts'),
];

test('redaction: env-style names, CLI flags and long hex keys', () => {
  for (const s of LEAKY) {
    const out = redact(s);
    for (const v of Object.values(V)) assert.ok(!out.includes(v), `${v} leaked: ${out}`);
    assert.match(out, /<redacted>/, s);
  }
  assert.equal(redact(J('export GITHUB_', 'TOKEN=abc')), J('export GITHUB_', 'TOKEN=<redacted>'));
  assert.equal(redact(J('AUTH_TOK', 'EN: xyz')), J('AUTH_TOK', 'EN: <redacted>'));
  assert.equal(redact('see C:/Users/JaneRoe/keys'), 'see ~/keys');
  // ordinary text survives
  for (const s of ['keyboard: use vim', 'monkey=banana', 'never use --key-file path', 'set NODE_ENV=production', 'git -c user.name=x', 'the auth flow is broken', 'use mysql -p to prompt', 'commit 3f9a2c1d']) {
    assert.equal(redact(s), s);
  }
});

test('env-style and flag secrets never reach terminal, JSON, HTML, card or the apply diff', () => {
  const { logs, proj } = corpus(LEAKY);
  const out = mkdtempSync(join(tmpdir(), 'sio-r2o-'));
  const json = run([logs, '--since', 'all', '--json']);
  assert.equal(json.status, 0, json.stderr);
  assert.ok(JSON.parse(json.stdout).clusters.length >= 5);
  const term = run([logs, '--since', 'all', '--top', '50', '--html', join(out, 'r.html'), '--card', join(out, 'c.svg')]);
  assert.equal(term.status, 0, term.stderr);
  const apply = run(['apply', logs, '--since', 'all', '--project', proj]);
  assert.equal(apply.status, 0, apply.stderr);
  const texts = { json: json.stdout, terminal: term.stdout, html: readFileSync(join(out, 'r.html'), 'utf8'), card: readFileSync(join(out, 'c.svg'), 'utf8'), apply: apply.stdout };
  for (const [where, text] of Object.entries(texts)) {
    for (const [name, v] of Object.entries(V)) assert.ok(!text.includes(v), `${name} leaked into ${where}`);
  }
});

const sig = (quote) => ({ id: quote, type: 'explicit', quote, tokens: features(quote).tokens });
const cl = (q) => ({ signals: [sig(q)], medoid: sig(q) });
const rule = (q) => ruleFor(cl(q));
const gate = (q) => { const c = cl(q); return ruleQuality(ruleFor(c), c); };

const POINTING = [
  "Don't delete that file.", "don't use that one", "don't run it yet", "don't commit yet",
  "don't merge this PR until the tests pass", "don't proceed until I confirm", "don't touch the other file",
  "don't change anything else in this file", "never delete the file", "stop editing those tests",
  "don't change anything else", "don't push this yet",
];

test('pointing-word junk is a one-off, not a rule', () => {
  for (const q of POINTING) {
    const g = gate(q);
    assert.ok(!g.ok, `"${q}" passed the gate as ${rule(q).rule}`);
  }
  // named objects still pass
  for (const q of ['from now on run the tests before you say done', 'never delete the migration files', "don't touch the generated client in src/api", 'never merge to main without a review']) {
    assert.ok(gate(q).ok, `${q}: ${JSON.stringify(gate(q))}`);
  }
});

test('unrelated messages do not merge on a generic noun like "file"', () => {
  const { logs } = corpus(["don't delete that file", "don't touch the other file", "stop, that's the wrong file", "don't change anything else in this file"]);
  const rep = JSON.parse(run([logs, '--since', 'all', '--json']).stdout);
  assert.ok(rep.clusters.every((c) => c.count <= 3), rep.clusters.map((c) => `${c.count}x ${c.rule}`).join('\n'));
  assert.ok(rep.clusters.every((c) => c.oneOff), 'none of these is a rule');
});

const STANDING = [
  ["don't tell me what you're going to do", 'Never tell me what you are going to do.'],
  ["don't show me the full diff every time", 'Never show me the full diff.'],
  ['keep lines under 100 characters', 'Always keep lines under 100 characters.'],
  ['from now on, write commit messages in the imperative mood', 'Always write commit messages in the imperative mood.'],
  ['use British spelling in this repo', 'Always use British spelling in this repo.'],
];

test('standing preferences are detected and pass the gate', () => {
  for (const [q, want] of STANDING) {
    const r = scoreSentence(q, { first: true, afterAgent: true, msgLen: q.length, recentCommands: [] });
    assert.ok(r, `not detected: ${q}`);
    const got = rule(q);
    assert.equal(got.rule, want);
    assert.ok(gate(q).ok, `${q}: ${JSON.stringify(gate(q))}`);
  }
  // a bug report with "every time" is not an instruction
  assert.equal(scoreSentence('every time I run the tests it fails', { first: true, afterAgent: true, msgLen: 40, recentCommands: [] }), null);
  // a task request is still a one-off
  assert.ok(!gate("don't implement anything, just give me a list of rules").ok);
});

test('unknown gerunds are never cut into non-words', () => {
  assert.equal(rule('stop giving me long summaries at the end').rule, 'Never give me long summaries at the end.');
  assert.equal(rule('stop pasting the whole stack trace into the PR').rule, 'Never paste the whole stack trace into the PR.');
  assert.equal(rule('stop frobnicating the config loader').rule, 'Stop frobnicating the config loader.');
  assert.equal(rule("don't bring in new dependencies").rule, 'Never bring in new dependencies.');
  assert.ok(gate('stop frobnicating the config loader').ok);
});

test('an all-one-off history neither claims silence nor points at apply', () => {
  const { logs } = corpus(["don't delete that file", "don't run it yet"]);
  const r = run([logs, '--since', 'all']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Your agent is listening/);
  assert.match(r.stdout, /No rules to propose; \d+ repeated fix/);
  assert.match(r.stdout, /say it as a rule in CLAUDE\.md yourself/);
  assert.doesNotMatch(r.stdout, /Run: npx sayitonce apply/);
});

test('apply writes through a symlinked CLAUDE.md and keeps the link', { skip: process.platform === 'win32' && 'symlinks need admin on Windows' }, async () => {
  const { symlinkSync, lstatSync } = await import('node:fs');
  const { planApply } = await import('../src/apply.js');
  const dir = mkdtempSync(join(tmpdir(), 'sio-r2l-'));
  const real = join(dir, 'shared-rules.md');
  writeFileSync(real, '# shared\n');
  symlinkSync(real, join(dir, 'CLAUDE.md'));
  const rep = { clusters: [{ id: 'c1', rule: 'Never add emojis to commit messages.', count: 2, sessions: 2, scope: 'project', projects: [{ name: 'x' }], lastSeen: '2026-11-01' }] };
  planApply(rep, { projectDir: dir, projectPath: 'x', write: true, demo: true });
  assert.ok(lstatSync(join(dir, 'CLAUDE.md')).isSymbolicLink());
  assert.match(readFileSync(real, 'utf8'), /Never add emojis/);
});
