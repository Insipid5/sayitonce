// Repo-page and landing-page checks: relative links and images resolve, social meta points at a file that exists,
// and the plugin skill only uses CLI flags and JSON fields that exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const SITE = 'https://insipid5.github.io/sayitonce/';

function localRefs(text) {
  const refs = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) refs.push(m[1]);
  for (const m of text.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)) refs.push(m[1]);
  return refs.filter((r) => !/^(https?:|mailto:|#)/.test(r)).map((r) => r.split('#')[0]).filter((r) => r && r !== './');
}

async function capture(argv) {
  let out = '';
  const code = await main(argv, { stdout: { write: (s) => { out += s; } }, stderr: { write() {} } });
  return { code, out };
}

test('README: every relative link and image exists', () => {
  const missing = localRefs(read('README.md')).filter((r) => !existsSync(join(ROOT, r)));
  assert.deepEqual(missing, []);
});

test('README: banner has a light variant for GitHub light mode', () => {
  assert.match(read('README.md'), /<picture>[\s\S]*prefers-color-scheme: light[\s\S]*banner-light\.png[\s\S]*<\/picture>/);
});

test('landing page: og and twitter images point at a file shipped in docs/', () => {
  for (const f of ['docs/index.html', 'docs/_landing.template.html']) {
    const html = read(f);
    for (const key of ['property="og:image"', 'name="twitter:image"']) {
      const m = html.match(new RegExp(`<meta ${key} content="([^"]+)"`));
      assert.ok(m, `${f} has ${key}`);
      assert.ok(m[1].startsWith(SITE), `${f} ${key} is absolute on the Pages site`);
      assert.ok(existsSync(join(ROOT, 'docs', m[1].slice(SITE.length))), `${m[1]} exists in docs/`);
    }
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
  }
});

test('landing page: relative assets exist', () => {
  const html = read('docs/index.html');
  const fonts = [...html.matchAll(/url\(([^)"']+)\)/g)].map((m) => m[1]);
  const missing = [...localRefs(html), ...fonts].filter((r) => !r.startsWith('data:') && !existsSync(join(ROOT, 'docs', r)));
  assert.deepEqual(missing, []);
});

test('landing page: grid children can shrink, so wide terminal lines do not widen the page on mobile', () => {
  // regression: at 390px the page was 725px wide because the hero <pre> forced its grid column open
  assert.ok(read('docs/_landing.template.html').includes('.hero>*,.grid2>*,.steps>*{min-width:0}'));
});

test('plugin skill: every flag it uses is a real CLI flag, and the JSON fields it names exist', async () => {
  const { out: help } = await capture(['--help']);
  const skill = read('plugin/skills/sayitonce/SKILL.md');
  const flags = [...new Set([...skill.matchAll(/(?<![\w-])--[a-z][a-z-]+/g)].map((m) => m[0]))];
  assert.ok(flags.length >= 5, 'skill mentions its flags');
  for (const f of flags) assert.ok(help.includes(f), `${f} is documented in --help`);
  const { out } = await capture(['--demo', '--json']);
  const report = JSON.parse(out);
  for (const k of ['rule', 'count', 'sessions', 'lastSeen', 'scope', 'covered', 'quotes']) {
    assert.ok(k in report.clusters[0], `cluster JSON has ${k}`);
    assert.ok(skill.includes(`\`${k}\``), `skill names ${k}`);
  }
});
