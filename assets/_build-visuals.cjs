// Regenerates banner.png, social-preview.png, hero.png, hero.gif, terminal.gif.
// Needs Playwright (chromium) and ffmpeg locally; neither is a project dependency.
// Usage: node assets/_build-visuals.cjs [report.json] [applyOutputFile]
// Every line of terminal text shown comes from real CLI output: the report JSON from
// `sayitonce --demo --json` and the plain-text output of `sayitonce apply --demo --no-color`.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const FONT = `@font-face{font-family:"JetBrains Mono";font-weight:500;src:url(file://${root}/docs/fonts/JetBrainsMono-Medium.ttf)}@font-face{font-family:"JetBrains Mono";font-weight:700;src:url(file://${root}/docs/fonts/JetBrainsMono-Bold.ttf)}@font-face{font-family:"JetBrains Mono";font-weight:800;src:url(file://${root}/docs/fonts/JetBrainsMono-ExtraBold.ttf)}@font-face{font-family:Inter;font-weight:400;src:url(file://${root}/docs/fonts/Inter-Regular.otf)}@font-face{font-family:Inter;font-weight:600;src:url(file://${root}/docs/fonts/Inter-SemiBold.otf)}`;
const BASE = `${FONT}*{box-sizing:border-box}body{margin:0;background:#0B0D10;color:#E8E6E3;font-family:Inter,sans-serif}.mono{font-family:"JetBrains Mono",monospace}`;
const MARK = `<svg viewBox="0 0 54 36" fill="none" stroke-width="3.6" stroke-linecap="round"><g stroke="#E8E6E3"><line x1="6" y1="3" x2="6" y2="33"/><line x1="18" y1="3" x2="18" y2="33"/><line x1="30" y1="3" x2="30" y2="33"/><line x1="42" y1="3" x2="42" y2="33"/></g><line x1="2" y1="28" x2="52" y2="8" stroke="#3DDC97"/></svg>`;

(async () => {
  const reportFile = process.argv[2] || path.join(root, 'test/fixtures/report.sample.json');
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const { ansiToHtml } = await import(path.join(root, 'docs/_build.mjs'));
  const { renderTerminal } = await import(path.join(root, 'src/report/terminal.js'));
  const { renderCard } = await import(path.join(root, 'src/report/card.js'));
  const { rulesBlock } = await import(path.join(root, 'src/report/shared.js'));

  const scan = ansiToHtml(renderTerminal(report, { color: true, width: 76, top: 2 })).replace(/\n$/, '').split('\n');
  const block = rulesBlock(report).split('\n');
  const diffLines = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8').replace(/\n+$/, '').split('\n') : ['--- CLAUDE.md', '+++ CLAUDE.md (sayitonce)', '@@ end of file @@', ...block.map((l) => '+' + l)];
  const diffHtml = diffLines.map((l) => {
    const e = l.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    if (/^\+\+\+|^---/.test(l)) return `<span style="opacity:.55">${e}</span>`;
    if (l.startsWith('@@')) return `<span style="color:#7aa7ff">${e}</span>`;
    if (l.startsWith('+')) return `<span style="color:#3DDC97">${e}</span>`;
    return e;
  });

  const TCSS = `.t{background:#07090b;border:1px solid #242a32;border-radius:14px;overflow:hidden;margin:0}
.bar{display:flex;gap:7px;padding:13px 16px;border-bottom:1px solid #242a32;align-items:center}.bar i{width:12px;height:12px;border-radius:50%;background:#2a2f37}.bar span{margin-left:10px;font:500 13px "JetBrains Mono";color:#8B919B}
pre{margin:0;padding:18px 22px;font-family:"JetBrains Mono",monospace;font-variant-ligatures:none;white-space:pre;color:#E8E6E3}
.prompt{color:#3DDC97}.cur{display:inline-block;width:.6em;height:1.1em;background:#E8E6E3;vertical-align:-2px}`;
  const termDiv = (title, bodyHtml, w, h, fsz = 14) => `<div class="t" style="width:${w}px;height:${h}px"><div class="bar"><i></i><i></i><i></i><span>${title}</span></div><pre style="font-size:${fsz}px;line-height:1.45">${bodyHtml}</pre></div>`;
  const termPage = (title, bodyHtml, w, h, fsz) => `<html><head><style>${BASE}body{padding:20px}${TCSS}</style></head><body>${termDiv(title, bodyHtml, w, h, fsz)}</body></html>`;

  const browser = await chromium.launch();
  const snap = async (html, w, h, out, scale = 1) => {
    const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
    await p.setContent(html, { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200);
    await p.screenshot({ path: out }); await p.close();
  };

  // social preview (1280x640) from the share card
  const card = renderCard(report).replace('width="1200" height="630"', 'width="1240" height="651"');
  await snap(`<html><head><style>${BASE}body{width:1280px;height:640px;display:grid;place-items:center;overflow:hidden}svg{display:block}</style></head><body>${card}</body></html>`, 1280, 640, path.join(root, 'assets/social-preview.png'));
  fs.copyFileSync(path.join(root, 'assets/social-preview.png'), path.join(root, 'docs/social-preview.png'));

  // banner (1600x400)
  const head = (report.clusters || []).find((c) => c.id === report.headline?.clusterId) || (report.clusters || [])[0];
  const escH = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const headRule = head.kind === 'swap' ? `Use <span class="k">${escH(head.prefer)}</span>, not <span class="s">${escH(head.avoid)}</span>.` : escH(head.rule.replace(/`/g, ''));
  // banner (1600x400): dark for GitHub dark mode, light for light mode (README uses <picture>)
  const bannerHtml = (t) => `<html><head><style>${BASE}body{width:1600px;height:400px;position:relative;overflow:hidden;color:${t.fg};background:radial-gradient(900px 420px at 8% 0,${t.glow},transparent 70%),${t.bg}}
.l{position:absolute;left:96px;top:70px}.l svg{height:64px}.l svg g{stroke:${t.fg}}.l svg>line{stroke:${t.mint}}.l h1{font:800 76px/1 "JetBrains Mono";letter-spacing:-.05em;margin:26px 0 14px}.l h1 em{font-style:normal;color:${t.mint}}.l p{font:400 26px Inter;color:${t.muted};margin:0}
.r{position:absolute;right:96px;top:70px;text-align:right}.r .n{font:800 190px/1 "JetBrains Mono";color:${t.mint};letter-spacing:-.07em}.r .n small{font-size:92px;color:${t.fg};letter-spacing:0}
.r .u{font:700 34px "JetBrains Mono";margin-top:6px}.k{color:${t.mint}}.s{color:${t.coral};text-decoration:line-through}</style></head><body>
<div class="l">${MARK}<h1>Say it once.<br><em>Your agent remembers.</em></h1><p>Turn the corrections you keep repeating into CLAUDE.md rules.</p></div>
<div class="r"><div class="n">${head.count}<small>x</small></div><div class="u">${headRule}</div></div></body></html>`;
  await snap(bannerHtml({ bg: '#0B0D10', fg: '#E8E6E3', muted: '#9a9ea8', mint: '#3DDC97', coral: '#E07A6F', glow: 'rgba(61,220,151,.18)' }), 1600, 400, path.join(root, 'assets/banner.png'));
  await snap(bannerHtml({ bg: '#F6F5F1', fg: '#14171B', muted: '#5d636c', mint: '#0E9A5F', coral: '#C24E3E', glow: 'rgba(14,154,95,.13)' }), 1600, 400, path.join(root, 'assets/banner-light.png'));

  // README hero: terminal + diff side by side, transparent background so it sits well on GitHub light and dark
  const heroPanel = (title, bodyHtml, w, fsz) => `<div class="t" style="width:${w}px;box-shadow:0 24px 48px -20px rgba(0,0,0,.45)"><div class="bar"><i></i><i></i><i></i><span>${title}</span></div><pre style="font-size:${fsz}px;line-height:1.5">${bodyHtml}</pre></div>`;
  {
    const p = await browser.newPage({ viewport: { width: 1500, height: 700 }, deviceScaleFactor: 1 });
    await p.setContent(`<html><head><style>${BASE}${TCSS}html,body{background:transparent}#h{display:inline-flex;gap:24px;align-items:stretch;padding:24px 30px 44px}</style></head><body><div id="h">${heroPanel('npx sayitonce --demo --top 2', `<span class="prompt">$</span> npx sayitonce --demo --top 2\n${scan.join('\n')}`, 640, 13)}${heroPanel('npx sayitonce apply --demo', `<span class="prompt">$</span> npx sayitonce apply --demo\n${diffHtml.join('\n')}`, 752, 12)}</div></body></html>`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200);
    await (await p.$('#h')).screenshot({ path: path.join(root, 'assets/hero.png'), omitBackground: true });
    await p.close();
  }
  if (process.env.SKIP_GIF) { await browser.close(); return; }

  // GIFs
  const W = 940, H = 640;
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siof-'));
  const page = await browser.newPage({ viewport: { width: W + 40, height: H + 40 }, deviceScaleFactor: 1 });
  const cmd1 = 'npx sayitonce --demo --top 2', cmd2 = 'npx sayitonce apply --demo';
  const render = async (lines, typed, cursor, n) => {
    const body = `<span class="prompt">$</span> ${typed}${cursor ? '<span class="cur"></span>' : ''}${lines.length ? '\n' + lines.join('\n') : ''}`;
    await page.setContent(termPage(typed.startsWith('npx sayitonce a') ? cmd2 : cmd1, body, W, H, 13.5), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(frameDir, `f${String(n).padStart(4, '0')}.png`) });
  };
  async function makeGif(name, seq) {
    fs.readdirSync(frameDir).forEach((f) => fs.unlinkSync(path.join(frameDir, f)));
    let n = 0;
    for (const f of seq) { for (let k = 0; k < f.hold; k++) { n++; } }
    // render each distinct frame once, hold via concat durations
    const list = []; let i = 0;
    for (const f of seq) { i++; await render(f.lines, f.typed, f.cursor, i); list.push(`file 'f${String(i).padStart(4, '0')}.png'\nduration ${f.hold / 10}`); }
    list.push(`file 'f${String(i).padStart(4, '0')}.png'`);
    fs.writeFileSync(path.join(frameDir, 'list.txt'), list.join('\n'));
    const out = path.join(root, 'assets', name);
    cp.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(frameDir, 'list.txt'), '-vf', 'fps=10,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48:stats_mode=diff[p];[b][p]paletteuse=dither=none', '-loop', '0', out]);
    console.log(name, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
  }
  const typeSeq = (cmd) => { const s = []; for (let i = 0; i <= cmd.length; i += 2) s.push({ lines: [], typed: cmd.slice(0, i), cursor: true, hold: 1 }); return s; };
  // terminal.gif: type + reveal scan
  let seq = typeSeq(cmd1); seq.push({ lines: [], typed: cmd1, cursor: false, hold: 4 });
  for (let i = 1; i <= scan.length; i += 2) seq.push({ lines: scan.slice(0, i), typed: cmd1, cursor: false, hold: 1 });
  seq.push({ lines: scan, typed: cmd1, cursor: false, hold: 40 });
  await makeGif('terminal.gif', seq);
  // hero.gif: scan, then apply diff
  const scanShort = scan.slice(0, 15);
  seq = typeSeq(cmd1); seq.push({ lines: scanShort, typed: cmd1, cursor: false, hold: 20 });
  const full = [...scanShort];
  seq.push(...typeSeq(cmd2).map((f) => ({ ...f, lines: [], typed: f.typed })));
  seq.push({ lines: [], typed: cmd2, cursor: false, hold: 4 });
  for (let i = 1; i <= diffHtml.length; i++) seq.push({ lines: diffHtml.slice(0, i), typed: cmd2, cursor: false, hold: 2 });
  seq.push({ lines: [...diffHtml], typed: cmd2, cursor: false, hold: 40 });
  await makeGif('hero.gif', seq);
  await browser.close();
})();
