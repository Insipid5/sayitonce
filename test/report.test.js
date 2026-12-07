import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderTerminal } from '../src/report/terminal.js';
import { renderHtml } from '../src/report/html.js';
import { renderCard } from '../src/report/card.js';

const sample = JSON.parse(fs.readFileSync(new URL('./fixtures/report.sample.json', import.meta.url), 'utf8'));
const ANSI = /\x1b\[/;

test('terminal: top line and rule', () => {
  const s = renderTerminal(sample, { color: false, width: 80 });
  assert.match(s, /23x\s+9 sessions/);
  assert.match(s, /Use `?pnpm`?, not `?npm`?\./);
  assert.match(s, /Run: npx sayitonce apply/);
  assert.match(s, /\|\|\|\|\//, 'tally with slashed fifth');
});

test('terminal: no color and NO_COLOR', () => {
  assert.ok(!ANSI.test(renderTerminal(sample, { color: false })));
  assert.ok(ANSI.test(renderTerminal(sample, { color: true })));
  process.env.NO_COLOR = '1';
  try { assert.ok(!ANSI.test(renderTerminal(sample, { color: true }))); } finally { delete process.env.NO_COLOR; }
});

test('terminal: width wrapping and top', () => {
  const s = renderTerminal(sample, { color: false, width: 50, top: 2 });
  for (const l of s.split('\n')) assert.ok(l.length <= 70, 'line too long: ' + l);
  assert.match(s, /\+6 more/);
});

test('terminal: covered section and empty report', () => {
  assert.match(renderTerminal(sample, { color: false }), /Already in your rules/);
  const s = renderTerminal({ ...sample, clusters: [], headline: null }, { color: false });
  assert.match(s, /No repeated corrections/);
});

test('card: 1200x630 svg with only headline data', () => {
  const svg = renderCard(sample);
  assert.match(svg, /viewBox="0 0 1200 630"/);
  assert.match(svg, />23</);
  assert.match(svg, /9 separate sessions/);
  assert.ok(!/acme-web|shopfront|told you|we use pnpm/.test(svg), 'no quotes or project names');
  assert.ok(!/https?:\/\//.test(svg.replace(/http:\/\/www.w3.org\/2000\/svg/g, '')));
});

test('html: single file, zero external requests', () => {
  const h = renderHtml(sample);
  assert.match(h, /^<!doctype html>/);
  assert.ok(!/<link\b/i.test(h));
  assert.ok(!/<script[^>]+src=/i.test(h));
  assert.ok(!/<img\b/i.test(h));
  assert.ok(!/@import|url\(\s*['"]?https?:/i.test(h));
  assert.ok(!/\b(fetch|XMLHttpRequest|WebSocket|sendBeacon)\b/.test(h));
  const stripped = h.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
  assert.ok(!/(src|href|action)=["']?https?:/i.test(stripped), 'no external urls');
});

test('html: content, light/dark, buttons', () => {
  const h = renderHtml(sample);
  assert.match(h, /prefers-color-scheme:light/);
  assert.match(h, /Download card/);
  assert.match(h, /Copy share text/);
  assert.match(h, /Copy all rules/);
  assert.equal((h.match(/class="copy"/g) || []).length, 8);
  assert.match(h, /Nothing left this machine/);
  assert.match(h, /class="strike">npm</);
  assert.match(h, /Already in your rules/);
});

test('html: escapes hostile text', () => {
  const evil = structuredClone(sample);
  evil.clusters[0].quotes[0].text = '<script>alert(1)</script>"><img src=x onerror=1>';
  evil.clusters[0].rule = 'Use `<b>x</b>`, not `npm`.';
  const h = renderHtml(evil);
  assert.ok(!h.includes('<script>alert(1)'));
  assert.ok(!h.includes('<img src=x'));
  assert.ok(!h.includes('<b>x</b>'));
});

test('redaction: planted secrets are not introduced by renderers', () => {
  // renderers never add data; verify nothing outside the report leaks (home path, env)
  const all = renderHtml(sample) + renderCard(sample) + renderTerminal(sample, { color: false });
  assert.ok(!all.includes(process.env.HOME + '/'));
  assert.ok(!/sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_/.test(all));
});

test('empty report renders everywhere', () => {
  const r = { ...sample, clusters: [], headline: null, totals: { corrections: 0, rulesProposed: 0, alreadyCovered: 0 } };
  assert.match(renderHtml(r), /No repeated corrections/);
  assert.match(renderCard(r), /No repeated corrections/);
});
