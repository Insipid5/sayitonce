// Terminal renderer. Pure function: Report -> string. Respects color + width.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso) {
  if (!iso) return '?';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return String(iso);
  return `${MONTHS[+m[2] - 1]} ${m[3]}`;
}

// Tally groups: four strokes and a slashed fifth, e.g. "||||/ ||||/ |||".
export function tally(n, maxGroups = 4) {
  const groups = Math.floor(n / 5);
  const rest = n % 5;
  const shown = Math.min(groups, maxGroups);
  const parts = Array(shown).fill('||||/');
  if (groups <= maxGroups && rest) parts.push('|'.repeat(rest));
  let s = parts.join(' ');
  if (groups > maxGroups) s += ` +${n - maxGroups * 5}`;
  return s;
}

function wrap(text, width) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > width) { lines.push(cur); cur = w; }
    else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

export function renderTerminal(report, opts = {}) {
  const color = opts.color !== false && !process.env.NO_COLOR;
  const top = opts.top ?? 10;
  const width = Math.max(40, Math.min(opts.width || process.stdout.columns || 80, 110));
  const esc = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  const bold = esc('1'), dim = esc('2'), mint = esc('38;2;61;220;151'), coral = esc('38;2;224;122;111;9'), amber = esc('38;2;255;178;36');
  const out = [];
  const st = report.stats || {};
  const agents = Object.keys(st.agents || {});

  const demoTag = report.demo ? ' [demo data]' : '';
  let counts = `${st.sessions ?? 0} sessions, ${st.projects ?? 0} projects, ${st.userMessages ?? 0} messages`;
  let ag = agents.length ? ` (${agents.join(', ')})` : '';
  if (10 + counts.length + ag.length + demoTag.length > width) ag = '';
  if (10 + counts.length + demoTag.length > width) counts = `${st.sessions ?? 0} sessions`;
  out.push(`${bold('sayitonce')} ${dim('·')} ${dim(counts + ag)}${report.demo ? ' ' + amber('[demo data]') : ''}`);
  out.push('');

  const clusters = report.clusters || [];
  if (!clusters.length) {
    out.push('No repeated corrections found. Nothing to write.');
    for (const n of st.notes || []) out.push(dim(`note: ${n}`));
    return out.join('\n') + '\n';
  }

  if (report.headline?.text) {
    for (const l of wrap(report.headline.text, width)) out.push(bold(l));
    out.push('');
  }

  const shown = clusters.filter((c) => !c.covered).slice(0, top);
  const covered = clusters.filter((c) => c.covered);
  const num = (c) => String(c.count).padStart(3);

  shown.forEach((c) => {
    const range = `${fmtDate(c.firstSeen)} to ${fmtDate(c.lastSeen)}`;
    out.push(`${mint(bold(num(c) + 'x'))}  ${c.sessions} sessions  ${dim(range)}  ${dim(tally(c.count))}`);
    out.push(`     ${styleRule(c.rule, c, { bold, mint, coral })}${c.unfixed ? ' ' + amber('(unfixed)') : ''}`);
    for (const q of (c.quotes || []).slice(0, 2)) {
      for (const l of wrap(`"${q.text}"`, width - 8)) out.push(`     ${dim(l)}`);
    }
    const proj = (c.projects || []).slice(0, 3).map((p) => p.name).join(', ');
    out.push(`     ${dim(`[${c.scope}${proj ? ': ' + proj : ''}]${c.hookable ? ' [hookable]' : ''}`)}`);
    out.push('');
  });

  if (covered.length) {
    out.push(dim('Already in your rules, still corrected:'));
    for (const c of covered) out.push(`  ${dim(`${c.count}x`)} ${c.rule} ${dim(c.coveredBy ? `(in ${c.coveredBy})` : '')}`);
    out.push('');
  }

  const more = clusters.filter((c) => !c.covered).length - shown.length;
  if (more > 0) out.push(dim(`+${more} more (use --top)`));
  for (const n of st.notes || []) out.push(dim(`note: ${n}`));
  out.push(`Run: ${bold('npx sayitonce apply')}`);
  return out.join('\n') + '\n';
}

// Colour the prefer entity mint and the avoided entity struck coral inside the rule text.
function styleRule(rule, c, { bold, mint, coral }) {
  let s = String(rule);
  const ph = [];
  const swap = (ent, fn) => {
    if (!ent) return;
    const tok = '`' + ent + '`';
    if (s.includes(tok)) { ph.push(fn(ent)); s = s.replace(tok, `\u0000${ph.length - 1}\u0000`); }
  };
  if (c.kind === 'swap') { swap(c.prefer, mint); swap(c.avoid, coral); }
  return bold(s).replace(/\u0000(\d+)\u0000/g, (_, i) => ph[+i]);
}
