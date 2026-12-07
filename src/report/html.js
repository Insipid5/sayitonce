// Single-file HTML report. Inline CSS/JS only: zero external requests.
import { esc, fmtDate, isoDay, tallySvg, ruleSegments, rulesBlock, shareText, applicable } from './shared.js';
import { renderCard } from './card.js';

const CSS = `
:root{--bg:#0B0D10;--text:#E8E6E3;--card:#14181D;--card2:#10141a;--line:#242a32;--muted:#8B919B;--mint:#3DDC97;--mint-ink:#06130d;--coral:#E07A6F;--amber:#FFB224;--shadow:0 1px 0 rgba(255,255,255,.03) inset,0 18px 40px -22px rgba(0,0,0,.8);
--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color-scheme:dark}
@media (prefers-color-scheme:light){:root:not([data-theme=dark]){--bg:#F5F2EA;--text:#14171C;--card:#FFFFFF;--card2:#FBF9F3;--line:#E2DDCF;--muted:#6B7078;--mint:#0A9A60;--mint-ink:#fff;--coral:#C0513F;--amber:#B26B00;--shadow:0 1px 0 #fff inset,0 14px 30px -20px rgba(40,30,10,.35);color-scheme:light}}
:root[data-theme=light]{--bg:#F5F2EA;--text:#14171C;--card:#FFFFFF;--card2:#FBF9F3;--line:#E2DDCF;--muted:#6B7078;--mint:#0A9A60;--mint-ink:#fff;--coral:#C0513F;--amber:#B26B00;--shadow:0 1px 0 #fff inset,0 14px 30px -20px rgba(40,30,10,.35);color-scheme:light}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
body:before{content:"";position:fixed;inset:0;pointer-events:none;background:radial-gradient(900px 420px at 12% -8%,color-mix(in srgb,var(--mint) 13%,transparent),transparent 70%)}
.wrap{position:relative;max-width:1080px;margin:0 auto;padding:0 24px}
.top{display:flex;align-items:center;justify-content:space-between;padding:22px 0}
.brand{display:flex;align-items:center;gap:12px;font:700 19px var(--mono);letter-spacing:-.01em}
.brand svg{height:26px;width:auto}
.top .r{display:flex;gap:10px;align-items:center}
.chip{font:600 11px var(--mono);letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;border:1px solid var(--line);border-radius:99px;color:var(--muted)}
.chip.demo{color:var(--amber);border-color:color-mix(in srgb,var(--amber) 45%,var(--line))}
button{font:600 13px var(--mono);cursor:pointer;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:10px;padding:8px 13px;transition:.15s}
button:hover{border-color:var(--mint);color:var(--mint)}
button.primary{background:var(--mint);color:var(--mint-ink);border-color:var(--mint)}button.primary:hover{filter:brightness(1.08);color:var(--mint-ink)}
button.ok{border-color:var(--mint);color:var(--mint)}
button:focus-visible,a:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
.hero{display:grid;grid-template-columns:1.05fr .95fr;gap:36px;align-items:center;padding:34px 0 44px}
.kicker{font:600 12px var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:0 0 6px}
.giant{font:800 clamp(104px,17vw,188px)/.86 var(--mono);letter-spacing:-.06em;color:var(--mint);margin:0}
.giant small{font-size:.46em;color:var(--text);letter-spacing:0;margin-left:.04em}
.headline{font:700 clamp(21px,2.6vw,28px)/1.25 var(--mono);letter-spacing:-.02em;margin:18px 0 16px;text-wrap:balance}
.sub{color:var(--muted);font:500 14px var(--mono);margin:0 0 18px}
.hero .tally{display:block;color:var(--muted);max-width:100%;height:auto;max-height:44px}
.cardbox{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:14px;box-shadow:var(--shadow)}
.cardbox svg.sharecard{display:block;width:100%;height:auto;border-radius:12px}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:0 0 56px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:var(--shadow)}
.stat b{display:block;font:800 34px/1.1 var(--mono);letter-spacing:-.03em}
.stat span{color:var(--muted);font:500 12px var(--mono);letter-spacing:.06em;text-transform:uppercase}
h2{font:800 26px var(--mono);letter-spacing:-.03em;margin:0 0 6px}
.lede{color:var(--muted);margin:0 0 22px}
.cluster{display:grid;grid-template-columns:150px 1fr;gap:6px 28px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px 24px;margin:0 0 16px;box-shadow:var(--shadow);position:relative}
.cluster .n{font:800 56px/1 var(--mono);letter-spacing:-.05em;color:var(--mint)}
.cluster .n small{font-size:.5em;color:var(--text)}
.cluster .rank{font:600 11px var(--mono);color:var(--muted);letter-spacing:.1em;margin-bottom:8px}
.cluster .tally{display:block;color:var(--muted);margin-top:12px;max-width:100%;height:auto;max-height:28px}
.rule{font:700 clamp(17px,2.2vw,22px)/1.3 var(--mono);letter-spacing:-.02em;margin:0 0 12px;word-break:break-word}
.keep{color:var(--mint)}.strike{color:var(--coral);text-decoration:line-through;text-decoration-thickness:2px}
.meta{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;color:var(--muted);font:500 13px var(--mono);margin-bottom:14px}
.tag{border:1px solid var(--line);border-radius:6px;padding:2px 8px;font:600 11px var(--mono);letter-spacing:.05em;text-transform:uppercase}
.tag.g{color:var(--mint);border-color:color-mix(in srgb,var(--mint) 40%,var(--line))}
.tag.w{color:var(--amber);border-color:color-mix(in srgb,var(--amber) 40%,var(--line))}
.span{margin:2px 0 14px}.span svg{display:block;width:100%;height:30px}
.span .lbl{display:flex;justify-content:space-between;color:var(--muted);font:500 11px var(--mono);margin-top:2px}
blockquote{margin:0 0 8px;padding:9px 13px;background:var(--card2);border:1px solid var(--line);border-left:3px solid var(--mint);border-radius:8px;font:500 13px/1.45 var(--mono);color:var(--text);word-break:break-word}
blockquote i{display:block;font-style:normal;color:var(--muted);font-size:11px;margin-top:3px}
.cluster .copy{position:absolute;top:18px;right:18px}
.covered .cluster{opacity:.78;padding:16px 22px}.covered .cluster .n{font-size:34px}
section{margin:0 0 56px}
pre.block{font-variant-ligatures:none;margin:0;padding:18px 20px;background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:auto;font:500 13px/1.65 var(--mono);box-shadow:var(--shadow)}
.rowbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap}
footer{border-top:1px solid var(--line);padding:26px 0 48px;color:var(--muted);font:500 13px var(--mono);display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}
footer b{color:var(--mint);font-weight:700}
.empty{padding:40px;text-align:center;border:1px dashed var(--line);border-radius:16px;color:var(--muted)}
@media (max-width:860px){.hero{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}.cluster{grid-template-columns:1fr}.cluster .copy{position:static;justify-self:start;margin-top:6px}.cluster .tally{display:none}}
@media print{body:before{display:none}button{display:none}}
`;

const JS = `
(function(){
var d=document;
function copy(t,btn){function done(){if(!btn)return;var o=btn.textContent;btn.textContent='Copied';btn.classList.add('ok');setTimeout(function(){btn.textContent=o;btn.classList.remove('ok')},1400)}
 if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(done,fb)}else fb();
 function fb(){var a=d.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';d.body.appendChild(a);a.select();try{d.execCommand('copy')}catch(e){}d.body.removeChild(a);done()}}
d.addEventListener('click',function(e){var b=e.target.closest('[data-copy],[data-copy-from],[data-dl],[data-theme-toggle]');if(!b)return;
 if(b.hasAttribute('data-copy'))copy(b.getAttribute('data-copy'),b);
 else if(b.hasAttribute('data-copy-from'))copy(d.getElementById(b.getAttribute('data-copy-from')).textContent,b);
 else if(b.hasAttribute('data-theme-toggle')){var r=d.documentElement,cur=r.getAttribute('data-theme')||(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');r.setAttribute('data-theme',cur==='light'?'dark':'light')}
 else if(b.getAttribute('data-dl')==='svg'){save(new Blob([svg()],{type:'image/svg+xml'}),'sayitonce-card.svg')}
 else if(b.getAttribute('data-dl')==='png'){var im=new Image();im.onload=function(){var c=d.createElement('canvas');c.width=1200;c.height=630;c.getContext('2d').drawImage(im,0,0,1200,630);c.toBlob(function(bl){save(bl,'sayitonce-card.png')},'image/png')};im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg())}
});
function svg(){var s=d.querySelector('svg.sharecard').outerHTML;if(s.indexOf('xmlns=')<0)s=s.replace('<svg','<svg xmlns="http://www.w3.org/2000/svg"');return s}
function save(bl,n){var a=d.createElement('a');a.href=URL.createObjectURL(bl);a.download=n;d.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);d.body.removeChild(a)},500)}
})();
`;

function ruleHtml(c) {
  return ruleSegments(c).map((s) => (s.role === 'prefer' ? `<span class="keep">${esc(s.t)}</span>` : s.role === 'avoid' ? `<span class="strike">${esc(s.t)}</span>` : esc(s.t))).join('');
}

function spanSvg(c, range) {
  const t0 = Date.parse(range?.since), t1 = Date.parse(range?.until);
  const f = Date.parse(c.firstSeen), l = Date.parse(c.lastSeen);
  if (!(t1 > t0) || isNaN(f) || isNaN(l)) return '';
  const pos = (t) => Math.max(0, Math.min(100, ((t - t0) / (t1 - t0)) * 100));
  const x1 = pos(f), x2 = Math.max(pos(l), x1 + 1.2);
  const dots = (c.quotes || []).map((q) => Date.parse(q.ts)).filter((t) => !isNaN(t)).map((t) => `<circle cx="${pos(t).toFixed(2)}%" cy="15" r="4.5" fill="var(--bg)" stroke="var(--mint)" stroke-width="2"/>`).join('');
  let weekly = '';
  if (Array.isArray(c.weekly) && c.weekly.length) {
    const m = Math.max(...c.weekly, 1), w = 100 / c.weekly.length;
    weekly = c.weekly.map((v, i) => `<rect x="${(i * w + w * 0.12).toFixed(2)}%" width="${(w * 0.76).toFixed(2)}%" y="${(28 - (v / m) * 26).toFixed(1)}" height="${((v / m) * 26).toFixed(1)}" rx="2" fill="var(--mint)" opacity=".85"/>`).join('');
    return `<div class="span"><svg preserveAspectRatio="none" aria-label="corrections per week">${weekly}</svg><div class="lbl"><span>${esc(fmtDate(range.since))}</span><span>${esc(fmtDate(range.until))}</span></div></div>`;
  }
  return `<div class="span"><svg aria-label="first to last seen"><line x1="0" x2="100%" y1="15" y2="15" stroke="var(--line)" stroke-width="2"/><line x1="${x1.toFixed(2)}%" x2="${x2.toFixed(2)}%" y1="15" y2="15" stroke="var(--mint)" stroke-width="6" stroke-linecap="round" opacity=".35"/>${dots}</svg><div class="lbl"><span>${esc(fmtDate(range.since))}</span><span>${esc(fmtDate(range.until))}</span></div></div>`;
}

function clusterHtml(c, i, range, compact) {
  const agents = Object.entries(c.agents || {}).filter(([, n]) => n).map(([a, n]) => `<span class="tag">${esc(a)} ${n}</span>`).join(' ');
  const projs = (c.projects || []).slice(0, 4).map((p) => esc(p.name)).join(', ');
  const quotes = compact ? '' : (c.quotes || []).slice(0, 5).map((q) => `<blockquote>${q.command ? '$ ' : ''}${esc(q.text)}<i>${esc(fmtDate(q.ts, true))} · ${esc(q.agent)}${q.project ? ' · ' + esc(q.project) : ''}</i></blockquote>`).join('');
  return `<article class="cluster" id="${esc(c.id)}">
<div><div class="rank">#${i + 1}</div><div class="n">${esc(c.count)}<small>x</small></div>${compact ? '' : tallySvg(c.count, { h: 28, ink: 'currentColor', accent: 'var(--mint)', maxGroups: 5, sw: 3, label: false })}</div>
<div><p class="rule">${ruleHtml(c)}</p>
<div class="meta"><span>${esc(c.sessions)} sessions</span><span>${esc(fmtDate(c.firstSeen))} to ${esc(fmtDate(c.lastSeen))}</span><span class="tag ${c.scope === 'global' ? 'g' : ''}">${esc(c.scope)}</span>${c.hookable ? '<span class="tag g">hookable</span>' : ''}${c.unfixed ? '<span class="tag w">unfixed</span>' : ''}${c.coveredBy ? `<span class="tag">in ${esc(c.coveredBy)}</span>` : ''}${agents}${projs ? `<span>${projs}</span>` : ''}</div>
${compact ? '' : spanSvg(c, range)}${quotes}</div>
${compact ? '' : `<button class="copy" data-copy="${esc(c.rule)}" aria-label="Copy rule">Copy rule</button>`}
</article>`;
}

export function renderHtml(report) {
  const st = report.stats || {};
  const clusters = report.clusters || [];
  const head = report.headline?.clusterId ? clusters.find((c) => c.id === report.headline.clusterId) : clusters.find((c) => !c.oneOff);
  const live = clusters.filter((c) => !c.covered && !c.oneOff);
  const oneOffs = clusters.filter((c) => c.oneOff && !c.covered);
  const covered = clusters.filter((c) => c.covered);
  const agents = Object.keys(st.agents || {});
  const card = renderCard(report).replace('<svg ', '<svg class="sharecard" ');
  const block = rulesBlock(report);
  const share = shareText(report);
  const range = report.range || {};
  const stat = (v, l) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`;

  const heroLeft = head
    ? `<div><p class="kicker">Corrections you keep repeating</p><h1 class="giant">${esc(head.count)}<small>x</small></h1><p class="headline">${esc(report.headline?.text || head.rule)}</p><p class="sub">${esc(head.sessions)} sessions · ${esc(fmtDate(head.firstSeen))} to ${esc(fmtDate(head.lastSeen, true))}</p>${tallySvg(head.count, { h: 44, ink: 'currentColor', accent: 'var(--mint)', maxGroups: 6, sw: 3.6, label: false })}</div>`
    : `<div><p class="kicker">Corrections you keep repeating</p><h1 class="headline" style="font-size:34px">No repeated corrections found.</h1><p class="sub">Nothing to write. Say it once, and it stays said.</p></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>sayitonce report${head ? ': ' + esc(head.count) + 'x ' + esc(head.rule) : ''}</title>
<meta name="description" content="Corrections you keep repeating to your coding agent, mined locally by sayitonce.">
<style>${CSS}</style></head><body><div class="wrap">
<div class="top"><div class="brand">${tallySvg(5, { h: 26, ink: 'currentColor', accent: 'var(--mint)', sw: 3.2, label: false })}sayitonce</div><div class="r">${report.demo ? '<span class="chip demo">demo data</span>' : ''}<button data-theme-toggle aria-label="Toggle light or dark theme">Theme</button></div></div>
<header class="hero">${heroLeft}
<div class="cardbox">${card}<div class="actions"><button class="primary" data-dl="png">Download card</button><button data-dl="svg">SVG</button><button data-copy="${esc(share)}">Copy share text</button></div></div></header>
<div class="stats">${stat(st.sessions ?? 0, 'sessions scanned')}${stat(report.totals?.corrections ?? 0, 'corrections')}${stat(report.totals?.rulesProposed ?? applicable(report).length, 'rules proposed')}${stat(agents.length || 0, agents.length === 1 ? 'agent' : 'agents')}</div>
<section><h2>Rules to write</h2><p class="lede">Ranked by how often you said them, then across how many sessions, then how recently. Quotes are redacted and stay in this file.</p>
${live.length ? live.map((c, i) => clusterHtml(c, i, range)).join('\n') : '<div class="empty">Nothing repeated enough to turn into a rule.</div>'}</section>
${live.length ? `<section><div class="rowbar"><div><h2>Copy all rules</h2><p class="lede" style="margin:0">Or run <code>npx sayitonce apply</code> to preview the diff. It writes nothing until you add <code>--write</code>.</p></div><button class="primary" data-copy-from="allrules">Copy all rules</button></div><pre class="block" id="allrules">${esc(block)}</pre></section>` : ''}
${oneOffs.length ? `<section class="covered"><h2>One-off fixes, not rules</h2><p class="lede">Repeated, but they read as fixes for one task rather than standing instructions. <code>apply</code> never writes these; reword one yourself if it is a real rule.</p>${oneOffs.map((c, i) => clusterHtml({ ...c, rule: `${c.rule} (${c.oneOffReason || 'one-off'})` }, i, range, true)).join('\n')}</section>` : ''}
${covered.length ? `<section class="covered"><h2>Already in your rules</h2><p class="lede">You wrote these down, and your agent still got corrected.</p>${covered.map((c, i) => clusterHtml(c, i, range, true)).join('\n')}</section>` : ''}
<footer><span><b>Generated locally.</b> Nothing left this machine.</span><span>sayitonce ${esc(report.tool?.version || '')} · ${esc(isoDay(report.generatedAt))}</span></footer>
</div><script>${JS}</script></body></html>
`;
}
