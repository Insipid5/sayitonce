import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { upsertBlock, buildBlock, unifiedDiff, planApply, ApplyError } from '../src/apply.js';
import { guardRules, guardScript, mergeSettings, GUARD_COMMAND } from '../src/hooks.js';

const C = (o) => ({ id: 'c1', rule: 'Use `pnpm`, not `npm`.', count: 5, sessions: 3, lastSeen: '2026-11-30T10:00:00.000Z', scope: 'project', covered: false, hookable: true, prefer: 'pnpm', avoid: 'npm', projects: [{ name: 'proj', path: '/x/proj', count: 5 }], ...o });

function report(dir, clusters) {
  const cs = clusters.map((c) => { const x = { ...c }; Object.defineProperty(x, '_signals', { value: [{ project: dir }], enumerable: false }); return x; });
  return { clusters: cs };
}

test('block insert/replace is idempotent and leaves outside text alone', () => {
  const block = buildBlock([C()]);
  assert.match(block, /^<!-- sayitonce:start -->\n## Corrections you keep repeating/);
  assert.match(block, /- Use `pnpm`, not `npm`\. <!-- 5x, 3 sessions, last 2026-11-30 -->/);
  const orig = '# My rules\n\n- be nice\n';
  const once = upsertBlock(orig, block);
  assert.equal(once, `${orig}\n${block}\n`);
  assert.equal(upsertBlock(once, block), once);
  assert.equal(upsertBlock('no newline', block), `no newline\n\n${block}\n`);
  assert.equal(upsertBlock('', block), `${block}\n`);
  assert.throws(() => upsertBlock('<!-- sayitonce:start -->\nx\n', block), ApplyError);
});

test('unified diff', () => {
  const d = unifiedDiff('a\nb\nc\n', 'a\nb\nX\nc\n', 'a/f', 'b/f');
  assert.match(d, /^--- a\/f\n\+\+\+ b\/f\n@@ -1,3 \+1,4 @@\n a\n b\n\+X\n c\n$/);
  assert.equal(unifiedDiff('same\n', 'same\n'), '');
  assert.match(unifiedDiff('', 'new\n', '/dev/null', 'b/f'), /@@ -0,0 \+1,1 @@\n\+new/);
});

test('apply: dry run writes nothing; --write twice is identical; backup exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-apply-'));
  const file = join(dir, 'CLAUDE.md');
  writeFileSync(file, '# Project\nKeep this.\n');
  const rep = report(dir, [C(), C({ id: 'c2', rule: 'Never use any in TypeScript.', covered: true, hookable: false })]);
  const dry = planApply(rep, { projectDir: dir, home: dir });
  assert.equal(dry.written, false);
  assert.equal(readFileSync(file, 'utf8'), '# Project\nKeep this.\n');
  assert.match(dry.changes[0].diff, /\+- Use `pnpm`, not `npm`\./);
  assert.ok(!dry.changes[0].diff.includes('any in TypeScript'));
  planApply(rep, { projectDir: dir, home: dir, write: true });
  const first = readFileSync(file, 'utf8');
  assert.ok(first.startsWith('# Project\nKeep this.\n\n<!-- sayitonce:start -->'));
  assert.equal(readFileSync(`${file}.sayitonce.bak`, 'utf8'), '# Project\nKeep this.\n');
  const again = planApply(rep, { projectDir: dir, home: dir, write: true });
  assert.equal(again.written, false);
  assert.equal(readFileSync(file, 'utf8'), first);
});

test('apply: unbalanced markers write nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-apply-'));
  writeFileSync(join(dir, 'CLAUDE.md'), 'x\n<!-- sayitonce:end -->\n');
  assert.throws(() => planApply(report(dir, [C()]), { projectDir: dir, home: dir, write: true }), ApplyError);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), 'x\n<!-- sayitonce:end -->\n');
});

test('apply: target selection and missing file creation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-apply-'));
  writeFileSync(join(dir, 'AGENTS.md'), '# agents\n');
  const p = planApply(report(dir, [C()]), { projectDir: dir, home: dir });
  assert.deepEqual(p.changes.map((c) => c.display), ['AGENTS.md']);
  const both = planApply(report(dir, [C()]), { projectDir: dir, home: dir, target: 'both', write: true });
  assert.deepEqual(both.changes.map((c) => c.display), ['CLAUDE.md', 'AGENTS.md']);
  assert.ok(existsSync(join(dir, 'CLAUDE.md')));
});

test('hooks: settings merge is idempotent and keeps other hooks', () => {
  const s0 = { model: 'x', hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'lint' }] }] } };
  const s1 = mergeSettings(s0);
  assert.equal(s1.model, 'x');
  assert.equal(s1.hooks.PreToolUse.length, 2);
  assert.deepEqual(s1.hooks.PreToolUse[1], { matcher: 'Bash', hooks: [{ type: 'command', command: GUARD_COMMAND }] });
  assert.deepEqual(mergeSettings(s1), s1);
});

test('hooks: generated guard blocks the avoided program with exit 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-hook-'));
  const f = join(dir, 'guard.mjs');
  const rules = guardRules([C(), C({ id: 'c2', prefer: null, avoid: 'git push --force', rule: 'Never force-push.', count: 4 })]);
  writeFileSync(f, guardScript(rules));
  const run = (command) => spawnSync(process.execPath, [f], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });
  const blocked = run('cd web && npm install');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /Use pnpm, not npm/);
  assert.equal(run('pnpm install').status, 0);
  assert.equal(run('git push --force origin main').status, 2);
  assert.equal(run('git push --force-with-lease').status, 0);
  assert.equal(spawnSync(process.execPath, [f], { input: 'not json', encoding: 'utf8' }).status, 0);
});

test('apply --hooks writes guard + settings with backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-hook-'));
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.json'), '{"permissions":{"allow":["Bash(ls)"]}}\n');
  planApply(report(dir, [C()]), { projectDir: dir, home: dir, hooks: true, write: true });
  const s = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(s.hooks.PreToolUse[0].matcher, 'Bash');
  assert.ok(existsSync(join(dir, '.claude', 'hooks', 'sayitonce-guard.mjs')));
  assert.ok(existsSync(join(dir, '.claude', 'settings.json.sayitonce.bak')));
  const again = planApply(report(dir, [C()]), { projectDir: dir, home: dir, hooks: true, write: true });
  assert.equal(again.written, false);
});
