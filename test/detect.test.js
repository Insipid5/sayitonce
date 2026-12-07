import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreSentence, extractEntities, splitSentences, looksLikeLog, detectSession } from '../src/detect/signals.js';
import { detectCommandFailures, cmdSigOf, errSigOf, programOf } from '../src/detect/commands.js';
import { findEntities, commandUses, familyOf } from '../src/detect/lexicon.js';
import { cleanText } from '../src/cluster/normalize.js';

const ctx = (o = {}) => ({ first: true, isFirstUser: false, afterAgent: true, afterInterrupt: false, rejection: false, msgLen: 40, recentCommands: [], ...o });

test('swap patterns pull out prefer/avoid', () => {
  const cases = [
    ['use pnpm, not npm', 'pnpm', 'npm'],
    ['No. Use pnpm instead of npm please', 'pnpm', 'npm'],
    ["don't use jest, we use vitest", 'vitest', 'jest'],
    ['python3 not python', 'python3', 'python'],
    ['npm -> pnpm', 'pnpm', 'npm'],
    ['instead of yarn, use bun', 'bun', 'yarn'],
  ];
  for (const [s, p, a] of cases) {
    const e = extractEntities(cleanText(s));
    assert.equal(e.prefer, p, s);
    assert.equal(e.avoid, a, s);
  }
});

test('entities from different families never pair', () => {
  const e = extractEntities(cleanText('use vitest, not npm'));
  assert.ok(!(e.prefer === 'vitest' && e.avoid === 'npm'));
});

test('context inference: "we use pnpm here" after npm install', () => {
  const e = extractEntities(cleanText('we use pnpm here'), ['npm install']);
  assert.deepEqual([e.prefer, e.avoid, e.how], ['pnpm', 'npm', 'context']);
});

test('corrections are kept, benign phrases dropped', () => {
  for (const s of ['No, use pnpm not npm', "Don't add comments to everything", 'I told you to never commit without asking', 'stop creating summary markdown files']) {
    assert.ok(scoreSentence(s, ctx()), s);
  }
  for (const s of ['no problem', "don't worry about it", 'never mind', 'stop the server and restart it', 'run the tests again', 'no, that is fine', 'should we use npm or pnpm?', 'Always wondered why that was']) {
    assert.equal(scoreSentence(s, ctx()), null, s);
  }
});

test('questions without a negator lose confidence', () => {
  const q = scoreSentence('why did you use npm?', ctx());
  const s = scoreSentence('why did you use npm', ctx());
  assert.ok(!q || q.confidence < s.confidence);
});

test('sentence splitting folds bare fillers into the next sentence', () => {
  assert.deepEqual(splitSentences('No. Use pnpm.'), ['No. Use pnpm.']);
  assert.equal(splitSentences('Stop adding comments. Also fix the header.').length, 2);
});

test('log-like pastes are ignored', () => {
  assert.ok(looksLikeLog('Traceback (most recent call last):\n  at foo\n  at bar\nerror: never do this'));
});

test('lexicon entity scan and command position', () => {
  assert.deepEqual(findEntities('use `pnpm` not npm').map((e) => e.entity), ['pnpm', 'npm']);
  assert.equal(familyOf('force-push'), 'vcs');
  assert.ok(commandUses('cd web && npm install', 'npm'));
  assert.ok(!commandUses('pnpm install', 'npm'));
  assert.ok(commandUses('git push --force origin main', 'git push --force'));
  assert.ok(!commandUses('git push --force-with-lease', 'git push --force'));
});

test('command signatures', () => {
  assert.equal(cmdSigOf('cd app && FOO=1 npm install lodash'), 'npm install');
  assert.equal(cmdSigOf('python scripts/x.py'), 'python');
  assert.equal(programOf('sudo docker ps'), 'docker');
  assert.equal(errSigOf('bash: python: command not found', 127), 'command not found');
  assert.equal(errSigOf(' ERR_PNPM_NO_LOCKFILE  x', 1), 'ERR_PNPM_NO_LOCKFILE');
  assert.equal(errSigOf('boom', 3), 'exit 3');
});

const ev = (seq, kind, extra = {}) => ({ seq, ts: `2026-11-01T10:${String(seq).padStart(2, '0')}:00.000Z`, kind, uid: `u${seq}`, ...extra });

test('command failure with a fix in the same family', () => {
  const s = { agent: 'claude', sessionId: 's', project: '/p', events: [
    ev(1, 'tool_use', { tool: { name: 'Bash', command: 'python run.py' }, toolUseId: 't1' }),
    ev(2, 'tool_result', { toolUseId: 't1', isError: true, text: 'python: command not found' }),
    ev(3, 'tool_use', { tool: { name: 'Bash', command: 'python3 run.py' }, toolUseId: 't2' }),
    ev(4, 'tool_result', { toolUseId: 't2', isError: false, text: 'ok' }),
  ] };
  const sig = detectCommandFailures(s);
  assert.equal(sig.length, 1);
  assert.equal(sig[0].prefer, 'python3');
  assert.equal(sig[0].avoid, 'python');
  assert.equal(sig[0].errSig, 'command not found');
  assert.equal(sig[0].confidence, 0.7);
});

test('rejections with a reason become signals; interrupts boost the next message', () => {
  const s = { agent: 'claude', sessionId: 's', project: '/p', events: [
    ev(1, 'user', { text: 'push it' }),
    ev(2, 'tool_use', { tool: { name: 'Bash', command: 'git push --force' }, toolUseId: 't1' }),
    ev(3, 'rejection', { toolUseId: 't1', text: 'never force push' }),
    ev(4, 'interrupt'),
    ev(5, 'user', { text: "don't start the dev server, it's already running" }),
  ] };
  const sig = detectSession(s);
  assert.equal(sig.length, 2);
  assert.equal(sig[0].type, 'rejection');
  assert.equal(sig[0].avoid, 'git push --force');
  assert.equal(sig[1].type, 'interrupt');
});

test('holdout set (labelled independently): detection precision >= 0.85, recall >= 0.75', async (t) => {
  const { evaluateHoldout, HOLDOUT } = await import('./holdout.mjs');
  const { existsSync } = await import('node:fs');
  if (!existsSync(HOLDOUT)) return t.skip('holdout set missing');
  const r = evaluateHoldout();
  t.diagnostic(`holdout: n=${r.n} precision=${r.precision.toFixed(3)} recall=${r.recall.toFixed(3)}`);
  console.log(`# holdout accuracy: precision=${r.precision.toFixed(3)} recall=${r.recall.toFixed(3)} (tp=${r.tp} fp=${r.fp} fn=${r.fn} tn=${r.tn}, n=${r.n})`);
  assert.ok(r.precision >= 0.85, `precision ${r.precision}`);
  assert.ok(r.recall >= 0.75, `recall ${r.recall}`);
});
