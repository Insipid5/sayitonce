// Share card: 1200x630 SVG. Shows only the headline rule, count and sessions.
import { PALETTE as P, esc, tallySvg, ruleSegments } from './shared.js';

const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const SANS = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";

function wrapSegs(segs, max) {
  // words with roles, wrapped to max chars per line, 3 lines max
  const words = [];
  for (const s of segs) for (const w of s.t.split(/(\s+)/)) if (w) words.push({ t: w, role: s.role });
  const lines = [[]];
  let len = 0;
  for (const w of words) {
    if (/^\s+$/.test(w.t)) { if (len) { lines.at(-1).push(w); len += w.t.length; } continue; }
    if (len + w.t.length > max && len) { lines.push([]); len = 0; }
    lines.at(-1).push(w); len += w.t.length;
  }
  return lines.slice(0, 3);
}

export function renderCard(report) {
  const c = (report.clusters || []).find((x) => x.id === report.headline?.clusterId) || (report.clusters || []).find((x) => !x.oneOff);
  const W = 1200, H = 630;
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="sayitonce share card">`;
  const bg = `<rect width="${W}" height="${H}" fill="${P.bg}"/><rect x="24" y="24" width="${W - 48}" height="${H - 48}" rx="22" fill="none" stroke="${P.line}" stroke-width="2"/>`;
  const brand = `<g transform="translate(80 70)">${tallySvg(5, { h: 34, ink: P.text, accent: P.mint, label: false, sw: 3.6 }).replace(/^<svg /, '<svg x="0" y="0" ')}<text x="76" y="26" fill="${P.text}" font-family="${MONO}" font-size="28" font-weight="700">sayitonce</text></g>`;
  if (!c) {
    return `${head}${bg}${brand}<text x="80" y="330" fill="${P.text}" font-family="${MONO}" font-size="56" font-weight="700">No repeated corrections.</text><text x="80" y="400" fill="${P.muted}" font-family="${SANS}" font-size="30">Say it once. Your agent remembers.</text></svg>`;
  }
  const digits = String(c.count).length;
  const numFs = digits > 2 ? 180 : 220;
  const numW = digits * numFs * 0.6 + numFs * 0.32;
  const sideX = Math.round(80 + numW + 36);
  const demoTag = report.demo ? `<text x="${W - 80}" y="96" text-anchor="end" fill="${P.amber}" font-family="${MONO}" font-size="20" letter-spacing="2">DEMO DATA</text>` : '';
  const num = `<text x="80" y="330" font-family="${MONO}" font-weight="800" font-size="${numFs}" fill="${P.mint}" letter-spacing="-6">${c.count}<tspan font-size="${Math.round(numFs * 0.5)}" fill="${P.text}" dx="6">x</tspan></text>`;
  const side = `<text x="${sideX}" y="262" fill="${P.text}" font-family="${SANS}" font-size="34" font-weight="600">times your agent was told</text><text x="${sideX}" y="312" fill="${P.muted}" font-family="${SANS}" font-size="30">across ${c.sessions} separate sessions</text>`;
  const lines = wrapSegs(ruleSegments(c), 36);
  const fs = 46, lh = 60, y0 = 430;
  let ruleSvg = '';
  lines.forEach((ln, i) => {
    const spans = ln.map((w) => {
      if (w.role === 'prefer') return `<tspan fill="${P.mint}" font-weight="700">${esc(w.t)}</tspan>`;
      if (w.role === 'avoid') return `<tspan fill="${P.coral}" text-decoration="line-through" font-weight="700">${esc(w.t)}</tspan>`;
      return `<tspan fill="${P.text}">${esc(w.t)}</tspan>`;
    }).join('');
    ruleSvg += `<text x="80" y="${y0 + i * lh}" xml:space="preserve" font-family="${MONO}" font-size="${fs}">${spans}</text>`;
  });
  const tally = `<g transform="translate(80 ${H - 160})">${tallySvg(c.count, { h: 30, ink: P.muted, accent: P.mint, maxGroups: 8, label: false, sw: 3 }).replace(/^<svg /, '<svg x="0" y="0" ')}</g>`;
  const foot = `<text x="80" y="${H - 52}" fill="${P.muted}" font-family="${SANS}" font-size="24">Say it once. Your agent remembers.</text><text x="${W - 80}" y="${H - 52}" text-anchor="end" fill="${P.mint}" font-family="${MONO}" font-size="26" font-weight="700">npx sayitonce</text>`;
  return `${head}${bg}${brand}${demoTag}${num}${side}${ruleSvg}${tally}${foot}</svg>`;
}
