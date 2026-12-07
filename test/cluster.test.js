import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../src/pipeline.js';
import { agglomerate, buildIdf, dedupeSignals } from '../src/cluster/cluster.js';
import { features } from '../src/cluster/normalize.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = join(ROOT, 'fixtures', 'demo');
const MINI = join(ROOT, 'test', 'fixtures', 'mini', 'claude');
const NOW = '2026-12-01T00:00:00.000Z';

test('mini corpus: swaps, command fixes and rejections cluster', async () => {
  const r = await scan({ paths: [MINI], since: 'all', now: NOW });
  const by = Object.fromEntries(r.clusters.map((c) => [c.key, c]));
  assert.equal(by['swap:pnpm>npm'].count, 3);
  assert.equal(by['swap:pnpm>npm'].sessions, 3);
  assert.equal(by['swap:pnpm>npm'].rule, 'Use `pnpm`, not `npm` (install, test).');
  assert.equal(by['swap:python3>python'].kind, 'command');
  assert.equal(by['avoid:git push --force'].count, 2);
  assert.ok(by['avoid:git push --force'].hookable);
  // "no problem, thanks" and the npm-or-pnpm question are not corrections
  assert.ok(!r._internal.signals.some((s) => /no problem|should we/.test(s.quote)));
});

test('fuzzy clustering groups paraphrases and keeps topics apart', () => {
  const qs = ['stop adding comments to everything', "don't add comments to every function", 'never add comments unless I ask',
    'do not commit without asking me first', 'never commit on my behalf without asking', "I told you not to commit without asking"];
  const sigs = qs.map((q, i) => ({ id: `s${i}`, sessionId: `x${i}`, agent: 'claude', type: 'explicit', quote: q, tokens: features(q).tokens, polarity: 'neg', confidence: 1 }));
  const idf = buildIdf([...qs, 'please fix the login form', 'add a test for the parser', 'commit the change', 'rename the variable']);
  const groups = agglomerate(sigs, idf).map((g) => g.map((s) => s.id).sort().join(','));
  assert.deepEqual(groups.sort(), ['s0,s1,s2', 's3,s4,s5']);
});

test('opposite polarity never merges', () => {
  const mk = (id, q, polarity) => ({ id, quote: q, tokens: features(q).tokens, polarity, type: 'explicit', confidence: 1 });
  const idf = buildIdf(['use tabs', 'never use tabs']);
  const g = agglomerate([mk('a', 'use the staging db', 'pos'), mk('b', 'do not use the staging db', 'neg')], idf);
  assert.equal(g.length, 2);
});

test('identical quotes within 60s in one session count once', () => {
  const s = (id, ts) => ({ id, sessionId: 's', type: 'explicit', quote: 'use pnpm', tokens: ['pnpm'], ts });
  assert.equal(dedupeSignals([s('a', '2026-01-01T00:00:00Z'), s('b', '2026-01-01T00:00:30Z'), s('c', '2026-01-01T00:05:00Z')]).length, 2);
});

const demoOk = existsSync(join(DEMO, 'expected.json')) && existsSync(join(DEMO, 'manifest.json'));

test('demo corpus meets the acceptance criteria', { skip: !demoOk && 'fixtures/demo not generated' }, async (t) => {
  const expected = JSON.parse(readFileSync(join(DEMO, 'expected.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(DEMO, 'manifest.json'), 'utf8')).entries;
  const t0 = Date.now();
  const r = await scan({ demo: true, since: 'all' });
  const ms = Date.now() - t0;
  assert.equal(r.clusters.length, 9, 'exactly 9 clusters');
  const label = new Map(manifest.map((e) => [e.uid, e.cluster]));
  const byLabel = {};
  let tp = 0, fp = 0;
  for (const c of r.clusters) {
    const counts = {};
    for (const s of c._signals) { const l = label.get(s.uid) || 'unlabelled'; counts[l] = (counts[l] || 0) + 1; if (l !== 'noise' && l !== 'unlabelled') tp++; else fp++; }
    const major = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    assert.ok(major !== 'noise' && major !== 'unlabelled', `cluster ${c.id} is noise`);
    assert.ok(!byLabel[major], `planted cluster ${major} split in two`);
    byLabel[major] = c;
  }
  for (const [id, e] of Object.entries(expected.clusters)) {
    const c = byLabel[id];
    assert.ok(c, `planted cluster ${id} found`);
    const tol = e.tolerance ?? 0;
    assert.ok(Math.abs(c.count - e.count) <= tol, `${id} count ${c.count} vs ${e.count}`);
    assert.ok(Math.abs(c.sessions - e.sessions) <= tol, `${id} sessions ${c.sessions} vs ${e.sessions}`);
    assert.equal(c.covered, !!e.covered, `${id} covered`);
  }
  const top = r.clusters[0];
  assert.equal(top.rule, 'Use `pnpm`, not `npm`.');
  assert.match(r.headline.text, /23 times across 9 sessions/);
  const planted = manifest.filter((e) => e.cluster !== 'noise');
  const found = new Set(r.clusters.flatMap((c) => c._signals.map((s) => s.uid)));
  const recall = planted.filter((e) => found.has(e.uid)).length / planted.length;
  const precision = tp / (tp + fp);
  t.diagnostic(`demo: ${r.clusters.length} clusters, signal precision=${precision.toFixed(3)} recall=${recall.toFixed(3)}, ${ms} ms`);
  console.log(`# demo accuracy: precision=${precision.toFixed(3)} recall=${recall.toFixed(3)} (${tp} signals in clusters, ${planted.length} planted)`);
  assert.ok(precision >= 0.95, `precision ${precision}`);
  assert.ok(recall >= 0.9, `recall ${recall}`);
  assert.ok(ms < 2000, `scan took ${ms} ms`);
});

test('demo JSON is byte-identical across runs', { skip: !demoOk && 'fixtures/demo not generated' }, async () => {
  const a = JSON.stringify(await scan({ demo: true, since: 'all' }), null, 2);
  const b = JSON.stringify(await scan({ demo: true, since: 'all' }), null, 2);
  assert.equal(a, b);
});

test('demo output leaks no planted secrets, emails or home paths', { skip: !demoOk && 'fixtures/demo not generated' }, async () => {
  const json = JSON.stringify(await scan({ demo: true, since: 'all' }));
  for (const bad of ['sk-test-FAKE', 'ghp_FAKE', 'dev@example.com', '/home/dev/']) assert.ok(!json.includes(bad), bad);
});
