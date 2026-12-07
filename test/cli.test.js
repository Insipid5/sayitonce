import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'sayitonce.js');
const demoOk = existsSync(join(ROOT, 'fixtures', 'demo', 'expected.json'));

function run(args, env = {}, cwd = ROOT) {
  const home = mkdtempSync(join(tmpdir(), 'sio-home-'));
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', SAYITONCE_NOW: '2026-12-01T00:00:00.000Z', CLAUDE_CONFIG_DIR: join(home, 'none'), CODEX_HOME: join(home, 'none'), GEMINI_HOME: join(home, 'none'), ...env },
  });
}

test('--help and --version', () => {
  const h = run(['--help']);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /Usage/);
  assert.match(h.stdout, /--hooks\s+\[experimental\]/);
  assert.match(h.stdout, /npx sayitonce --demo/);
  const v = run(['-v']);
  assert.equal(v.stdout.trim(), JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
});

test('bad usage exits 2 with a hint', () => {
  for (const args of [['--nope'], ['--since', 'yesterday'], ['--write'], ['--top', '0'], ['--agent', 'copilot'], ['--html'], ['apply', '--target', 'x']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /sayitonce: .*\nRun "sayitonce --help"/);
  }
});

test('nothing found is not an error', () => {
  const r = run([]);
  assert.equal(r.status, 0);
  const j = run(['--json']);
  assert.equal(j.status, 0);
  const rep = JSON.parse(j.stdout);
  assert.equal(rep.clusters.length, 0);
  assert.match(j.stderr, /note: No Claude Code logs found/i);
});

test('explicit paths and missing paths', () => {
  const r = run(['--json', join(ROOT, 'test', 'fixtures', 'mini', 'claude'), '--since', 'all']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).clusters[0].key, 'swap:pnpm>npm');
  const m = run(['/definitely/not/here']);
  assert.equal(m.status, 0);
});

test('--demo prints the headline and is fast', { skip: !demoOk }, () => {
  const t0 = Date.now();
  const r = run(['--demo']);
  const ms = Date.now() - t0;
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /23x\s+9 sessions/);
  assert.match(r.stdout, /Use `?pnpm`?, not `?npm`?/);
  assert.ok(ms < 2000, `${ms} ms`);
});

test('--demo --json is pure JSON and byte-identical across runs', { skip: !demoOk }, () => {
  const a = run(['--demo', '--json']);
  const b = run(['--demo', '--json']);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, b.stdout);
  const rep = JSON.parse(a.stdout);
  assert.equal(rep.schema, 1);
  assert.equal(rep.clusters.length, 9);
  assert.equal(rep.generatedAt, '2026-12-01T00:00:00.000Z');
});

test('--html and --card write files', { skip: !demoOk || !existsSync(join(ROOT, 'src', 'report', 'html.js')) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-out-'));
  const r = run(['--demo', '--html', join(dir, 'r.html'), '--card', join(dir, 'c.svg')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(dir, 'r.html'), 'utf8'), /<html/i);
  assert.match(readFileSync(join(dir, 'c.svg'), 'utf8'), /<svg/);
});

test('apply --demo only prints a diff', { skip: !demoOk }, () => {
  const f = join(ROOT, 'fixtures', 'demo', 'projects', 'acme-web', 'CLAUDE.md');
  const before = readFileSync(f, 'utf8');
  const r = run(['apply', '--demo', '--project', 'acme-web', '--write']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\+<!-- sayitonce:start -->/);
  assert.match(r.stdout, /Demo mode: nothing is written/);
  assert.equal(readFileSync(f, 'utf8'), before);
});

const line = (o) => `${JSON.stringify(o)}\n`;

test('apply in a real project: dry run, write, idempotent, backup, hooks', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'sio-cfg-'));
  const proj = mkdtempSync(join(tmpdir(), 'sio-proj-'));
  const dir = join(cfg, 'projects', 'p');
  mkdirSync(dir, { recursive: true });
  for (const [sid, day, text] of [['a', 10, 'no, use pnpm not npm'], ['b', 12, 'pnpm, not npm!!'], ['c', 14, 'I told you: pnpm, not npm']]) {
    const base = { sessionId: sid, cwd: proj, type: 'user' };
    writeFileSync(join(dir, `${sid}.jsonl`),
      line({ ...base, uuid: `${sid}1`, timestamp: `2026-11-${day}T10:00:00Z`, message: { role: 'user', content: 'set things up' } })
      + line({ ...base, type: 'assistant', uuid: `${sid}2`, timestamp: `2026-11-${day}T10:01:00Z`, message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${sid}`, name: 'Bash', input: { command: 'npm install' } }] } })
      + line({ ...base, uuid: `${sid}3`, timestamp: `2026-11-${day}T10:02:00Z`, message: { role: 'user', content: text } }));
  }
  const original = '# Proj\n\nHand-written rules stay.\n';
  writeFileSync(join(proj, 'CLAUDE.md'), original);
  const env = { CLAUDE_CONFIG_DIR: cfg };
  const dry = run(['apply'], env, proj);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\+- Use `pnpm`, not `npm` \(install\)\. <!-- 3x, 3 sessions, last 2026-11-14 -->/);
  assert.match(dry.stdout, /Run again with --write/);
  assert.equal(readFileSync(join(proj, 'CLAUDE.md'), 'utf8'), original);
  const w1 = run(['apply', '--write'], env, proj);
  assert.equal(w1.status, 0, w1.stderr);
  const after1 = readFileSync(join(proj, 'CLAUDE.md'), 'utf8');
  assert.ok(after1.startsWith(`${original}\n<!-- sayitonce:start -->`));
  assert.equal(readFileSync(join(proj, 'CLAUDE.md.sayitonce.bak'), 'utf8'), original);
  const w2 = run(['apply', '--write'], env, proj);
  assert.match(w2.stdout, /No changes/);
  assert.equal(readFileSync(join(proj, 'CLAUDE.md'), 'utf8'), after1);
  const hk = run(['apply', '--hooks', '--write'], env, proj);
  assert.equal(hk.status, 0, hk.stderr);
  const guardFile = join(proj, '.claude', 'hooks', 'sayitonce-guard.mjs');
  assert.ok(existsSync(guardFile));
  const guard = spawnSync(process.execPath, [guardFile], { input: JSON.stringify({ tool_input: { command: 'npm i' } }), encoding: 'utf8' });
  assert.equal(guard.status, 2);
  assert.ok(statSync(join(proj, '.claude', 'settings.json')).size > 0);
});
