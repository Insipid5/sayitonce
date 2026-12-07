// Build docs/index.html from _landing.template.html.
// Usage: node bin/sayitonce.js --demo --json > /tmp/demo.json && node docs/_build.mjs /tmp/demo.json
// (without an argument it falls back to test/fixtures/report.sample.json, which is NOT the live demo output)
// The terminal block is the real renderTerminal output (from --demo --json when available).
import fs from 'node:fs';
import { renderTerminal } from '../src/report/terminal.js';

const here = new URL('.', import.meta.url);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function ansiToHtml(text) {
  let out = '', open = 0;
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0, m;
  const close = () => { while (open) { out += '</span>'; open--; } };
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index));
    last = re.lastIndex;
    const codes = m[1].split(';').map(Number);
    if (codes[0] === 0 || m[1] === '') { close(); continue; }
    let style = '';
    if (codes[0] === 1) style = 'font-weight:700';
    else if (codes[0] === 2) style = 'opacity:.55';
    else if (codes[0] === 38 && codes[1] === 2) {
      style = `color:rgb(${codes[2]},${codes[3]},${codes[4]})`;
      if (codes.includes(9)) style += ';text-decoration:line-through';
    }
    out += `<span style="${style}">`; open++;
  }
  out += esc(text.slice(last));
  close();
  return out;
}

export function terminalHtml(report, opts = {}) {
  return ansiToHtml(renderTerminal(report, { color: true, width: 78, top: 3, ...opts }));
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const file = process.argv[2] || new URL('../test/fixtures/report.sample.json', import.meta.url);
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tpl = fs.readFileSync(new URL('_landing.template.html', here), 'utf8');
  const lines = terminalHtml(report).replace(/\n$/, '').split('\n').map((l, i) => `<div class="ln" style="--i:${i}">${l || '&nbsp;'}</div>`).join('');
  fs.writeFileSync(new URL('index.html', here), tpl.replace('{{TERMINAL}}', lines));
  console.log('wrote docs/index.html');
}
