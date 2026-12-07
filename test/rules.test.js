import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ruleFor, headlinePhrase } from '../src/rules/templates.js';
import { loadRules, coveredBy, stripBlock } from '../src/rules/dedupe.js';
import { scopeOf } from '../src/rules/scope.js';
import { features } from '../src/cluster/normalize.js';

const sig = (quote, extra = {}) => ({ id: quote, type: 'explicit', quote, tokens: features(quote).tokens, ...extra });
const cl = (quotes, extra = {}) => {
  const signals = quotes.map((q) => (typeof q === 'string' ? sig(q) : q));
  return { signals, medoid: signals[0], ...extra };
};

test('swap template, with subcommands for package managers', () => {
  const c = cl([sig('use pnpm', { prev: { command: 'npm install' } }), sig('pnpm!', { prev: { command: 'npm run build' } })], { prefer: 'pnpm', avoid: 'npm' });
  assert.equal(ruleFor(c).rule, 'Use `pnpm`, not `npm` (install, run).');
  assert.equal(ruleFor(c).kind, 'swap');
  assert.equal(headlinePhrase({ ...c, rule: 'x' }), 'use pnpm, not npm');
});

test('command-only clusters', () => {
  const f = { type: 'cmd_failure', quote: 'python x.py', cmdSig: 'python', errSig: 'command not found', tokens: [] };
  assert.equal(ruleFor(cl([f], { prefer: 'python3', avoid: 'python' })).rule, 'Run `python3` instead of `python`; `python` fails here (command not found).');
  const u = ruleFor(cl([f]));
  assert.equal(u.rule, '`python` keeps failing here (command not found).');
  assert.equal(u.unfixed, true);
});

test('never / always / fallback templates', () => {
  assert.equal(ruleFor(cl(['No, stop adding comments to every function'])).rule, 'Do not add comments to every function.');
  assert.equal(ruleFor(cl(["don't create summary markdown files, I never read them"])).rule, 'Never create summary markdown files.');
  assert.equal(ruleFor(cl(['always run the linter before you commit, because CI fails'])).rule, 'Always run the linter before you commit.');
  assert.equal(ruleFor(cl(['the header must stay sticky'])).rule, 'The header must stay sticky.');
  assert.equal(ruleFor(cl(['never use any in typescript'])).rule, 'Never use any in TypeScript.');
});

test('dedupe against existing rules ignores the sayitonce block', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sio-rules-'));
  const f = join(dir, 'CLAUDE.md');
  writeFileSync(f, '# Rules\n- Always use pnpm for installs\n- Never use `any` in TypeScript.\n<!-- sayitonce:start -->\n- Use `bun`, not `npm`.\n<!-- sayitonce:end -->\n');
  const rules = loadRules([f]);
  assert.equal(rules.length, 2);
  assert.ok(coveredBy({ prefer: 'pnpm', avoid: 'npm', rule: 'Use `pnpm`, not `npm`.' }, rules));
  assert.ok(coveredBy({ rule: 'Never use any in TypeScript.', medoid: sig('no any in typescript please') }, rules));
  assert.equal(coveredBy({ prefer: 'bun', avoid: 'npm', rule: 'Use `bun`, not `npm`.' }, rules), null);
  assert.ok(!stripBlock('a<!-- sayitonce:start -->b<!-- sayitonce:end -->c').includes('b'));
});

test('scope: 3+ projects is global', () => {
  assert.equal(scopeOf([{ project: '/a' }, { project: '/b' }]).scope, 'project');
  const g = scopeOf([{ project: '/a' }, { project: '/b' }, { project: '/c' }, { project: '/a' }]);
  assert.equal(g.scope, 'global');
  assert.deepEqual(g.projects[0], { path: '/a', count: 2 });
});
