import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function files(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(m?js|cjs)$/.test(e)) out.push(p);
  }
  return out;
}

test('no network or subprocess modules in src/ and bin/', () => {
  const banned = [
    /from\s+['"](node:)?(http|https|http2|net|dgram|tls|dns|child_process)['"]/,
    /import\(\s*['"](node:)?(http|https|http2|net|dgram|tls|dns|child_process)['"]\s*\)/,
    /require\(\s*['"](node:)?(http|https|http2|net|dgram|tls|dns|child_process)['"]\s*\)/,
    /\bfetch\(/,
    /\bXMLHttpRequest\b|\bWebSocket\b/,
  ];
  const hits = [];
  for (const f of [...files(join(ROOT, 'src')), ...files(join(ROOT, 'bin'))]) {
    const text = readFileSync(f, 'utf8');
    for (const re of banned) if (re.test(text)) hits.push(`${f.slice(ROOT.length + 1)}: ${re}`);
  }
  assert.deepEqual(hits, []);
});

test('package.json has zero dependencies', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const k of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies', 'bundledDependencies']) {
    assert.ok(!pkg[k] || Object.keys(pkg[k]).length === 0, k);
  }
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.engines.node.includes('18'));
});
