import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAll, parseFile, discoverRoots, parseSince, sniffFile, inProjects, cwdHash, collectAll } from '../src/parsers/index.js';
import { cleanUserText } from '../src/parsers/claude.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(ROOT, 'fixtures', 'demo');
const expected = JSON.parse(readFileSync(path.join(DEMO, 'expected.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(DEMO, 'manifest.json'), 'utf8')).entries;
const KINDS = ['user', 'assistant', 'tool_use', 'tool_result', 'interrupt', 'rejection'];
const tmp = () => mkdtempSync(path.join(tmpdir(), 'sayitonce-'));

const demoRoots = { claude: path.join(DEMO, 'claude'), codex: path.join(DEMO, 'codex'), gemini: path.join(DEMO, 'gemini') };

test('every demo file parses to the expected per-kind event counts', async () => {
  for (const [rel, exp] of Object.entries(expected.files)) {
    const stats = { skipped: 0, notes: [] };
    const sessions = await parseFile(path.join(DEMO, rel), exp.agent, { stats });
    assert.equal(sessions.length, 1, rel);
    const s = sessions[0];
    const counts = Object.fromEntries(KINDS.map((k) => [k, s.events.filter((e) => e.kind === k).length]));
    assert.deepEqual(counts, exp.kinds, `${exp.code} ${rel}`);
    assert.equal(s.events.length, exp.events, rel);
    assert.equal(stats.skipped, exp.skipped, `skipped in ${rel}`);
    assert.equal(s.agent, exp.agent);
    assert.equal(s.sessionId, exp.sessionId);
    // gemini project is resolved only through parseAll's cwd map
    if (exp.agent !== 'gemini') assert.equal(s.project, exp.project, rel);
  }
});

test('sniffing picks the right parser for every demo file', async () => {
  for (const [rel, exp] of Object.entries(expected.files)) {
    assert.equal(await sniffFile(path.join(DEMO, rel)), exp.agent, rel);
  }
});

test('event shape follows Interface A', async () => {
  const { sessions } = await collectAll({ roots: demoRoots, agents: ['claude', 'codex', 'gemini'] });
  for (const s of sessions) {
    assert.ok(['claude', 'codex', 'gemini'].includes(s.agent));
    assert.ok(s.sessionId && s.file && s.project);
    assert.match(s.startedAt, /^\d{4}-\d\d-\d\dT/);
    let prev = '';
    s.events.forEach((e, i) => {
      assert.equal(e.seq, i);
      assert.ok(KINDS.includes(e.kind));
      assert.equal(typeof e.uid, 'string');
      if (e.ts) { assert.ok(e.ts >= prev, 'sorted by ts'); prev = e.ts; }
      if (e.kind === 'user') assert.ok(e.text && !/^\s*</.test(e.text) && !/system-reminder/.test(e.text));
      if (e.kind === 'tool_use') assert.ok(e.tool && e.tool.name);
      if (e.kind === 'tool_result') { assert.equal(typeof e.isError, 'boolean'); assert.ok(e.text.length <= 2000); }
      if (e.kind === 'rejection') assert.equal(typeof e.text, 'string');
    });
  }
});

test('parseAll over the demo: 32 sessions, gemini projects resolved, chronological claude order', async () => {
  const it = parseAll({ paths: [DEMO], agents: ['claude', 'codex', 'gemini'] });
  const sessions = [];
  for await (const s of it) sessions.push(s);
  assert.equal(sessions.length, expected.totals.sessions);
  assert.equal(it.stats.sessions, 32);
  assert.equal(it.stats.skipped, expected.totals.skippedLines);
  const by = (a) => sessions.filter((s) => s.agent === a).length;
  assert.deepEqual({ claude: by('claude'), codex: by('codex'), gemini: by('gemini') }, expected.totals.agents);
  for (const s of sessions.filter((x) => x.agent === 'gemini')) assert.match(s.project, /^\/home\/dev\/code\//);
  const projects = new Set(sessions.map((s) => s.project));
  assert.equal(projects.size, expected.totals.projects);
  // the original of the resumed session comes first
  const resumed = Object.entries(expected.files).find(([, f]) => f.resumedFrom);
  const order = sessions.map((s) => path.relative(DEMO, s.file).split(path.sep).join('/'));
  assert.ok(order.indexOf(resumed[1].resumedFrom) < order.indexOf(resumed[0]));
});

test('after uid dedupe every planted message appears exactly once, in the right session', async () => {
  const seen = new Set();
  const found = new Map();
  for await (const s of parseAll({ roots: demoRoots, agents: ['claude', 'codex', 'gemini'] })) {
    for (const e of s.events) {
      if (seen.has(e.uid)) continue;
      seen.add(e.uid);
      found.set(e.uid, { s, e });
    }
  }
  for (const m of manifest) {
    const hit = found.get(m.uid);
    assert.ok(hit, `planted ${m.cluster} missing: ${m.text}`);
    assert.equal(hit.s.sessionId, m.sessionId, m.text);
    if (m.type === 'cmd_failure') {
      assert.equal(hit.e.kind, 'tool_use');
      assert.equal(hit.e.tool.command, m.text);
      const res = hit.s.events.find((x) => x.kind === 'tool_result' && x.toolUseId === hit.e.toolUseId);
      assert.ok(res && res.isError, `failure result for ${m.text}`);
    } else if (m.type === 'rejection') {
      assert.equal(hit.e.kind, 'rejection');
      assert.equal(hit.e.text, m.text);
    } else {
      assert.equal(hit.e.kind, 'user');
      assert.equal(hit.e.text, m.text);
    }
  }
  // planted counts per cluster survive dedupe
  for (const [id, c] of Object.entries(expected.clusters)) {
    const ms = manifest.filter((m) => m.cluster === id);
    assert.equal(ms.length, c.count, id);
    assert.equal(new Set(ms.map((m) => m.sessionId)).size, c.sessions, id);
  }
});

test('since and projects filters', async () => {
  const now = expected.now;
  const { sessions: recent } = await collectAll({ roots: demoRoots, agents: ['claude', 'codex', 'gemini'], since: '30d', now });
  assert.ok(recent.length > 0 && recent.length < 32);
  for (const s of recent) for (const e of s.events) if (e.ts) assert.ok(e.ts >= '2026-11-01');
  const { sessions: acme } = await collectAll({ roots: demoRoots, agents: ['claude', 'codex', 'gemini'], projects: ['/home/dev/code/acme-web'] });
  assert.ok(acme.length >= 7);
  assert.ok(acme.every((s) => s.project === '/home/dev/code/acme-web'));
  const { sessions: all } = await collectAll({ roots: demoRoots, since: '90d', now, agents: ['claude', 'codex', 'gemini'] });
  assert.equal(all.length, 32, 'the whole demo corpus sits inside the default 90 day window');
});

test('claude: synthetic user lines are dropped, reminders stripped, interrupts and rejections mapped', async () => {
  assert.equal(cleanUserText('<command-name>/clear</command-name>'), null);
  assert.equal(cleanUserText('<system-reminder>x</system-reminder>'), null);
  assert.equal(cleanUserText('Caveat: The messages below'), null);
  assert.equal(cleanUserText('This session is being continued from a previous conversation that ran out'), null);
  assert.equal(cleanUserText('fix it\n<system-reminder>never do X</system-reminder>'), 'fix it');
  const dir = tmp();
  const f = path.join(dir, 's.jsonl');
  const L = (o) => JSON.stringify({ sessionId: 's', cwd: '/w', timestamp: '2026-01-01T00:00:00Z', ...o });
  writeFileSync(f, [
    L({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'hello' } }),
    L({ type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm i' } }] } }),
    L({ type: 'user', uuid: 'u2', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\nuse pnpm" }] } }),
    L({ type: 'user', uuid: 'u3', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
    L({ type: 'user', uuid: 'u4', isSidechain: true, message: { role: 'user', content: "don't" } }),
    L({ type: 'user', uuid: 'u5', isMeta: true, message: { role: 'user', content: "don't" } }),
    L({ type: 'assistant', uuid: 'a2', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'python x.py' } }] } }),
    L({ type: 'user', uuid: 'u6', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Exit code 127\nbash: python: command not found' }] } }),
    L({ type: 'assistant', uuid: 'a3', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: '/w/a.ts' } }] } }),
    '{"type":"user", broken',
    '',
  ].join('\n'));
  const stats = { skipped: 0, notes: [] };
  const [s] = await parseFile(f, undefined, { stats });
  assert.deepEqual(s.events.map((e) => e.kind), ['user', 'tool_use', 'rejection', 'interrupt', 'tool_use', 'tool_result', 'tool_use']);
  assert.equal(s.events[1].tool.command, 'npm i');
  assert.equal(s.events[2].text, 'use pnpm');
  assert.equal(s.events[5].exitCode, 127);
  assert.equal(s.events[5].isError, true);
  assert.equal(s.events[6].tool.path, '/w/a.ts');
  assert.equal(s.events[0].uid, 'u1');
  assert.equal(stats.skipped, 1);
});

test('codex: wrapped and legacy lines, bash -lc unwrapping, exit codes, aborted turns', async () => {
  const dir = tmp();
  const f = path.join(dir, 'rollout-2026-01-01T00-00-00-11111111-2222-3333-4444-555555555555.jsonl');
  const W = (type, payload, ts = '2026-01-01T00:00:01Z') => JSON.stringify({ timestamp: ts, type, payload });
  writeFileSync(f, [
    W('session_meta', { id: 'sess-1', cwd: '/repo' }),
    W('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] }),
    W('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'run tests' }] }),
    W('event_msg', { type: 'user_message', message: 'run tests' }),
    W('response_item', { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'npm test'] }), call_id: 'c1' }),
    W('response_item', { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'boom', metadata: { exit_code: 1 } }) }),
    W('response_item', { type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'ls -la' }), call_id: 'c2' }),
    W('response_item', { type: 'function_call_output', call_id: 'c2', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nok' }),
    W('event_msg', { type: 'turn_aborted', reason: 'interrupted' }),
    W('response_item', { type: 'function_call_output', call_id: 'c3', output: 'exec command rejected by user' }),
    'not json',
  ].join('\n'));
  const stats = { skipped: 0, notes: [] };
  const [s] = await parseFile(f, undefined, { stats });
  assert.equal(s.sessionId, 'sess-1');
  assert.equal(s.project, '/repo');
  assert.deepEqual(s.events.map((e) => e.kind), ['user', 'tool_use', 'tool_result', 'tool_use', 'tool_result', 'interrupt', 'rejection']);
  assert.equal(s.events[1].tool.command, 'npm test');
  assert.equal(s.events[2].exitCode, 1);
  assert.equal(s.events[2].isError, true);
  assert.equal(s.events[3].tool.command, 'ls -la');
  assert.equal(s.events[4].isError, false);
  assert.equal(stats.skipped, 1);

  const legacy = path.join(dir, 'rollout-legacy.jsonl');
  writeFileSync(legacy, [
    JSON.stringify({ id: 'leg-1', timestamp: '2025-05-01T00:00:00Z', instructions: null }),
    JSON.stringify({ record_type: 'state' }),
    JSON.stringify({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'use pnpm' }] }),
    JSON.stringify({ type: 'local_shell_call', call_id: 'x', action: { command: ['bash', '-lc', 'pnpm i'] } }),
  ].join('\n'));
  const [l] = await parseFile(legacy, 'codex');
  assert.equal(l.sessionId, 'leg-1');
  assert.deepEqual(l.events.map((e) => e.kind), ['user', 'tool_use']);
  assert.equal(l.events[1].tool.command, 'pnpm i');
});

test('gemini: chats preferred over logs.json, cancelled calls are rejections, hash maps to cwd', async () => {
  const dir = tmp();
  const cwd = '/home/dev/code/x';
  const h = cwdHash(cwd);
  mkdirSync(path.join(dir, 'tmp', h, 'chats'), { recursive: true });
  writeFileSync(path.join(dir, 'tmp', h, 'chats', 'session-1.json'), JSON.stringify({
    sessionId: 'g1', messages: [
      { id: '1', timestamp: '2026-01-01T00:00:00Z', type: 'user', content: 'hi' },
      { id: '2', timestamp: '2026-01-01T00:00:01Z', type: 'user', content: '/stats' },
      { id: '3', timestamp: '2026-01-01T00:00:02Z', type: 'gemini', content: '', toolCalls: [
        { id: 'a', name: 'run_shell_command', args: { command: 'npm i' }, status: 'error', result: [{ functionResponse: { response: { output: 'Exit Code: 1' } } }], resultDisplay: 'npm ERR!' },
        { id: 'b', name: 'run_shell_command', args: { command: 'git push -f' }, status: 'cancelled' },
      ] },
    ],
  }));
  writeFileSync(path.join(dir, 'tmp', h, 'logs.json'), JSON.stringify([
    { sessionId: 'g1', type: 'user', message: 'hi', timestamp: '2026-01-01T00:00:00Z' },
    { sessionId: 'g2', type: 'user', message: 'only in logs', timestamp: '2026-01-02T00:00:00Z' },
  ]));
  const { sessions } = await collectAll({ roots: { gemini: dir }, agents: ['gemini'] });
  assert.equal(sessions.length, 2);
  const g1 = sessions.find((s) => s.sessionId === 'g1');
  assert.deepEqual(g1.events.map((e) => e.kind), ['user', 'tool_use', 'tool_result', 'tool_use', 'rejection']);
  assert.equal(g1.events[2].exitCode, 1);
  assert.equal(g1.events[2].isError, true);
  assert.equal(g1.project, `gemini:${h.slice(0, 8)}`);
  const g2 = sessions.find((s) => s.sessionId === 'g2');
  assert.equal(g2.events[0].text, 'only in logs');
  const [mapped] = await parseFile(path.join(dir, 'tmp', h, 'chats', 'session-1.json'), 'gemini', { cwdByHash: new Map([[h, cwd]]) });
  assert.equal(mapped.project, cwd);
});

test('corrupt, empty and unknown files never throw; missing roots give one-line notes', async () => {
  const dir = tmp();
  const files = {
    'empty.jsonl': '',
    'garbage.jsonl': '\u0000\u0001 not json at all\n{{{',
    'chat.json': '{"sessionId": "x", "messages": [',
    'logs.json': 'nope',
    'weird.json': '[1,2,3]',
  };
  for (const [n, c] of Object.entries(files)) {
    writeFileSync(path.join(dir, n), c);
    for (const a of [undefined, 'claude', 'codex', 'gemini']) {
      const r = await parseFile(path.join(dir, n), a, { stats: { skipped: 0, notes: [] } });
      assert.ok(Array.isArray(r));
    }
  }
  const missing = path.join(dir, 'nope');
  const it = parseAll({ roots: { claude: missing, codex: missing, gemini: missing, cursor: missing } });
  for await (const _ of it) assert.fail('no sessions expected');
  assert.equal(it.stats.notes.length, 3);
  for (const n of it.stats.notes) assert.doesNotMatch(n, /\n/);
  const it2 = parseAll({ paths: [dir] });
  for await (const _ of it2) { /* nothing parseable */ }
});

test('discoverRoots honours env overrides; parseSince; inProjects', () => {
  const r = discoverRoots({ env: { CLAUDE_CONFIG_DIR: '/c', CODEX_HOME: '/x', GEMINI_HOME: '/g' }, home: '/h', platform: 'linux' });
  assert.equal(r.claude, '/c');
  assert.equal(r.codex, '/x');
  assert.equal(r.gemini, '/g');
  const d = discoverRoots({ env: {}, home: '/h', platform: 'linux' });
  assert.equal(d.claude, path.join('/h', '.claude'));
  assert.equal(d.codex, path.join('/h', '.codex'));
  assert.equal(d.gemini, path.join('/h', '.gemini'));
  const now = new Date('2026-12-01T00:00:00Z');
  assert.equal(parseSince('90d', now).toISOString(), '2026-09-02T00:00:00.000Z');
  assert.equal(parseSince('2w', now).toISOString(), '2026-11-17T00:00:00.000Z');
  assert.equal(parseSince('all', now), null);
  assert.throws(() => parseSince('soon', now));
  assert.ok(inProjects('/a/b/c', ['/a/b']));
  assert.ok(!inProjects('/a/bc', ['/a/b']));
  assert.ok(inProjects('gemini:abcd1234', ['gemini:abcd1234']));
  assert.ok(inProjects('/x', []));
});

test('gen-fixtures is deterministic and the committed corpus is up to date', () => {
  const out = tmp();
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-fixtures.mjs'), out], { stdio: 'pipe' });
  const list = (d, pre = '') => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(path.join(d, e.name), `${pre}${e.name}/`) : [`${pre}${e.name}`])).sort();
  const gen = list(out);
  assert.deepEqual(gen, list(DEMO));
  for (const f of gen) assert.ok(readFileSync(path.join(out, f)).equals(readFileSync(path.join(DEMO, f))), `${f} differs: run node scripts/gen-fixtures.mjs`);
});

test('holdout set: 60 corrections, 60 others, valid shape', () => {
  const rows = readFileSync(path.join(ROOT, 'test', 'fixtures', 'holdout', 'holdout.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.filter((r) => r.label === 'correction').length, 60);
  assert.equal(rows.filter((r) => r.label === 'other').length, 60);
  for (const r of rows) {
    assert.equal(typeof r.text, 'string');
    if (r.prevKind) assert.ok(['user', 'assistant', 'tool_use', 'tool_result', 'interrupt', 'rejection'].includes(r.prevKind));
  }
  assert.equal(new Set(rows.map((r) => r.text)).size, rows.length);
});

test('cursor (stretch): user bubbles from state.vscdb, or a note when node:sqlite is missing', async () => {
  const { loadSqlite, CURSOR_NOTE } = await import('../src/parsers/cursor.js');
  const sqlite = await loadSqlite();
  const dir = tmp();
  const db = path.join(dir, 'state.vscdb');
  if (!sqlite) {
    writeFileSync(db, '');
    const stats = { skipped: 0, notes: [] };
    assert.deepEqual(await parseFile(db, 'cursor', { stats }), []);
    assert.deepEqual(stats.notes, [CURSOR_NOTE]);
    return;
  }
  const d = new sqlite.DatabaseSync(db);
  d.exec('CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB)');
  const put = d.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)');
  put.run('composerData:abc12345-x', JSON.stringify({ composerId: 'abc12345-x', createdAt: 1764547200000, fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }, { bubbleId: 'b2', type: 2 }, { bubbleId: 'b3', type: 1 }] }));
  put.run('bubbleId:abc12345-x:b1', JSON.stringify({ type: 1, text: 'add a button' }));
  put.run('bubbleId:abc12345-x:b2', JSON.stringify({ type: 2, text: 'done' }));
  put.run('bubbleId:abc12345-x:b3', JSON.stringify({ type: 1, text: 'use pnpm, not npm' }));
  d.close();
  const [s] = await parseFile(db, 'cursor', { stats: { skipped: 0, notes: [] } });
  assert.equal(s.agent, 'cursor');
  assert.deepEqual(s.events.map((e) => e.text), ['add a button', 'use pnpm, not npm']);
});
