// GET /api/article-page?slug=<id> — full article HTML, server-rendered so that
// og:title / og:description / og:image / og:url are in the first HTML (social
// sharing and Google need this; client-side JS cannot do it).
// Rewrites in vercel.json map /a/<id>.html here, so article URLs do not change.
// Template replicates the live static a/*.html pages: same classes, same
// header, same language-switch script (adapted to fetch /api/article).
"use strict";
const { getArticle, siteUrl, setCache } = require("../lib/data");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

const CATS_ZH = {hk:"港聞",china:"中國",world:"國際",finance:"財經",tech:"科技",entertainment:"娛樂",others:"副刊",columns:"名人專欄"};

const STANDARD_FOOTER = "摘要由本站重新編寫，圖片版權歸原新聞機構所有。";

// UI strings that follow the language switcher (title/summary/tags already do
// via /api/article). Source names arrive from the DB as one string, so known
// sources are mapped here; anything unlisted falls back to the stored name.
const READ_ORIG = { en: "Read original \u2192", zh_hant: "閱讀原文 \u2192", zh_hans: "阅读原文 \u2192" };
// Share button: one button, not ten. Mobile uses the system share sheet
// (navigator.share — the phone's own apps, including WeChat/WhatsApp);
// desktop opens a small panel with direct links: WhatsApp, Facebook, X,
// Telegram, Weibo (service.weibo.com share URL) and WeChat (QR code scanned
// with the phone — WeChat has no web share URL). Copy link is in the panel.
const SHARE_BTN = { en: "Share", zh_hant: "分享", zh_hans: "分享" };
const SHARE_PANEL_TITLE = { en: "Share this article", zh_hant: "分享這篇文章", zh_hans: "分享这篇文章" };
const SHARE_COPY = { en: "Copy link", zh_hant: "複製連結", zh_hans: "复制链接" };
const SHARE_COPIED = { en: "Copied", zh_hant: "已複製", zh_hans: "已复制" };
const SHARE_WECHAT_HINT = { en: "Scan with WeChat to share", zh_hant: "用微信掃一掃分享", zh_hans: "用微信扫一扫分享" };

// Canonical URL: always the primary www host. The same article is served
// from both apex and www (siteUrl follows the request host), and with no
// declared canonical Google picks one itself — 2026-11-17 Search Console:
// 21 sports www pages listed as duplicates because Google chose the apex
// version. A fixed www canonical stops that.
const CANONICAL_BASE = "https://www.hkcnexpress.com";
const FOOTER_TEXT = {
  en: "Summary rewritten by this site. Image copyright belongs to the original news organisation.",
  zh_hant: STANDARD_FOOTER,
  zh_hans: "摘要由本站重新编写，图片版权归原新闻机构所有。",
};
const SOURCE_NAMES = {
  "香港電台": { en: "RTHK", zh_hans: "香港电台" },
  "政府新聞處": { en: "Information Services Department", zh_hans: "政府新闻处" },
  "京報網": { zh_hans: "京报网" },
  "立康醫療": { zh_hans: "立康医疗" },
  "都市日報": { zh_hans: "都市日报" },
  "UHK 港生活": { zh_hans: "UHK 港生活" },
  "新假期": { zh_hans: "新假期" },
  "Dim Sum Daily": { zh_hans: "Dim Sum Daily" },
};

// published_at is an instant (Supabase renders timestamptz as UTC, seed rows
// carry +08:00); display it as Hong Kong wall time, not the raw UTC string
// (an early-morning HKT article otherwise shows the previous day).
// Full publish date for the article page, Traditional Chinese by default;
// the client script re-renders it for the other two languages (see LANG_SCRIPT).
function fmtFullDateHant(iso) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return (iso || "").slice(0, 16).replace("T", " ");
  // Hong Kong is UTC+8 all year (no DST): shift the instant, then read UTC parts.
  const h = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${h.getUTCFullYear()}年${h.getUTCMonth() + 1}月${h.getUTCDate()}日 ${p(h.getUTCHours())}:${p(h.getUTCMinutes())}（香港時間）`;
}

// Inline script from the live article pages, with one change: it fetches
// /api/article?slug= instead of ../data/<date>.json (there are no data files here).
const LANG_SCRIPT = `
(function(){
  var SITE='中港新聞速報';
  var READ_ORIG=${JSON.stringify(READ_ORIG)};
  var FOOTER_TEXT=${JSON.stringify(FOOTER_TEXT)};
  var SHARE_BTN=${JSON.stringify(SHARE_BTN)};
  var SHARE_PANEL_TITLE=${JSON.stringify(SHARE_PANEL_TITLE)};
  var SHARE_COPY=${JSON.stringify(SHARE_COPY)};
  var SHARE_COPIED=${JSON.stringify(SHARE_COPIED)};
  var SHARE_WECHAT_HINT=${JSON.stringify(SHARE_WECHAT_HINT)};
  var SOURCE_NAMES=${JSON.stringify(SOURCE_NAMES)};
  // Relative time + full publish date, all three languages. Same rules as
  // the list page (assets/app.js): relative only for the last 24 hours,
  // computed in the browser and refreshed every minute — never baked into
  // server HTML (the page is cached 60s, a baked "2 hours ago" would go
  // stale). A future timestamp clamps to "just now", never a future wording.
  var REL={en:{now:'just now',min:'min ago',hour:'hour ago',hours:'hours ago',hkt:'HKT'},zh_hant:{now:'剛剛',min:'分鐘前',hour:'小時前',hours:'小時前',hkt:'香港時間'},zh_hans:{now:'刚刚',min:'分钟前',hour:'小时前',hours:'小时前',hkt:'香港时间'}};
  function relTime(iso){ if(!iso) return ''; var ms=Date.now()-new Date(iso).getTime(); if(isNaN(ms)) return ''; var r=REL[LANG]||REL.zh_hant; if(ms<60000) return r.now; var mins=Math.floor(ms/60000); if(mins<60) return mins+' '+r.min; var hrs=Math.floor(mins/60); if(hrs<24) return hrs+' '+(hrs===1?r.hour:r.hours); return ''; }
  function fmtFullDate(iso){
    var d=new Date(iso||''); if(isNaN(d.getTime())) return (iso||'').slice(0,16).replace('T',' ');
    var h=new Date(d.getTime()+8*3600*1000);
    var p=function(n){ return (n<10?'0':'')+n; };
    var y=h.getUTCFullYear(), mo=h.getUTCMonth()+1, da=h.getUTCDate(), hh=p(h.getUTCHours()), mm=p(h.getUTCMinutes());
    var r=REL[LANG]||REL.zh_hant;
    if(LANG==='en'){ var MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; return da+' '+MON[mo-1]+' '+y+', '+hh+':'+mm+' ('+r.hkt+')'; }
    return y+'年'+mo+'月'+da+'日 '+hh+':'+mm+'（'+r.hkt+'）';
  }
  function updatePubDate(){
    var el=document.getElementById('pubDate'); if(!el) return;
    var ts=el.getAttribute('data-ts'); if(!ts) return;
    var rel=relTime(ts);
    el.textContent=fmtFullDate(ts)+(rel?' · '+rel:'');
  }
  setInterval(updatePubDate,60000);
  function esc(s){return String(s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c];});}
  function setLogo(){var dark=document.documentElement.getAttribute('data-theme')==='dark';var bn=document.getElementById('brandName');if(bn&&bn.style.display==='flex')return;var l=document.getElementById('logoLight'),d=document.getElementById('logoDark');if(l&&d){l.style.display=dark?'none':'';d.style.display=dark?'':'none';}}
  var LANG='zh_hant';
  try{ LANG=localStorage.getItem('hks_lang')||'zh_hant'; }catch(e){}
  var aid=location.pathname.split('/').pop().replace(/\\.html$/,'');
  function pick(o){ return (o&&(o[LANG]||o.zh_hant))||''; }
  function setActive(){
    var btns=document.querySelectorAll('.lang-switch button');
    for(var i=0;i<btns.length;i++) btns[i].classList.toggle('active', btns[i].getAttribute('data-lang')===LANG);
  }
  function apply(a){
    setActive();
    updatePubDate();
    document.documentElement.lang = LANG==='en'?'en':(LANG==='zh_hans'?'zh-CN':'zh-Hant');
    var ro=document.getElementById('readOrig');
    if(ro) ro.textContent=READ_ORIG[LANG]||READ_ORIG.zh_hant;
    var sb=document.getElementById('shareBtn');
    if(sb) sb.textContent=SHARE_BTN[LANG]||SHARE_BTN.zh_hant;
    var spt=document.getElementById('sharePanelTitle');
    if(spt) spt.textContent=SHARE_PANEL_TITLE[LANG]||SHARE_PANEL_TITLE.zh_hant;
    var sc=document.getElementById('shareCopy');
    if(sc&&sc.getAttribute('data-copied')!=='1') sc.textContent=SHARE_COPY[LANG]||SHARE_COPY.zh_hant;
    var swh=document.getElementById('shareWechatHint');
    if(swh) swh.textContent=SHARE_WECHAT_HINT[LANG]||SHARE_WECHAT_HINT.zh_hant;
    var pf=document.getElementById('pageFooter');
    if(pf&&pf.getAttribute('data-standard')==='1') pf.textContent=FOOTER_TEXT[LANG]||FOOTER_TEXT.zh_hant;
    if(!a) return;
    var h1=document.querySelector('h1.article-title');
    var lead=document.querySelector('p.article-summary');
    var tags=document.querySelector('.article-tags');
    var t=pick(a.title), s=pick(a.summary);
    if(h1&&t) h1.textContent=t;
    if(lead&&s) lead.textContent=s;
    if(tags&&a.tags){
      var arr=a.tags[LANG]||a.tags.zh_hant||[];
      if(typeof arr==='string') arr=[arr];
      var h='';
      for(var i=0;i<arr.length;i++) h+='<button class="tag">#'+esc(arr[i])+'</button>';
      tags.innerHTML=h;
    }
    var ct=document.getElementById('catTag');
    if(ct){
      var CL={hk:{en:'HK News',zh_hans:'港闻'},china:{en:'China',zh_hans:'中国'},world:{en:'World',zh_hans:'国际'},finance:{en:'Finance',zh_hans:'财经'},tech:{en:'Tech',zh_hans:'科技'},entertainment:{en:'Entertainment',zh_hans:'娱乐'},others:{en:'Features',zh_hans:'副刊'},columns:{en:'Columns',zh_hans:'名人专栏'}};
      var ck=ct.getAttribute('data-cat');
      if(!ct.getAttribute('data-zh')) ct.setAttribute('data-zh',ct.textContent);
      ct.textContent=(LANG!=='zh_hant'&&CL[ck]&&CL[ck][LANG])||ct.getAttribute('data-zh');
    }
    var sn=document.getElementById('srcName');
    if(sn){
      var n=(a.source&&(a.source.name||a.source))||'';
      var m=SOURCE_NAMES[n];
      sn.textContent=(m&&m[LANG])||n;
    }
    if(t) document.title=t+' | '+SITE;
  }
  var btns=document.querySelectorAll('.lang-switch button');
  for(var i=0;i<btns.length;i++)(function(b){
    b.addEventListener('click',function(){
      LANG=b.getAttribute('data-lang');
      try{ localStorage.setItem('hks_lang',LANG); }catch(e){}
      apply(window.__ADATA||null);
    });
  })(btns[i]);
  var tb=document.getElementById('themeBtn');
  function setIcon(){ if(tb) tb.textContent=document.documentElement.getAttribute('data-theme')==='dark'?'\\u2600\\uFE0F':'\\uD83C\\uDF19'; }
  if(tb) tb.addEventListener('click',function(){
    var cur=document.documentElement.getAttribute('data-theme')==='dark';
    var t=cur?'light':'dark';
    document.documentElement.setAttribute('data-theme',t);
    try{ localStorage.setItem('hks_theme',t); }catch(e){}
    setIcon(); setLogo();
  });
  // One Share button. Mobile (touch UA + navigator.share): the system share
  // sheet — the phone's own apps (WeChat, WhatsApp, ...) appear there, no
  // panel needed. Desktop / no system share: a small panel with direct
  // links, built fresh at click time so the title matches the current
  // language and the URL is the live one.
  var shareBtn=document.getElementById('shareBtn');
  var sharePanel=document.getElementById('sharePanel');
  var shareQr=document.getElementById('shareQr');
  var shareCopyBtn=document.getElementById('shareCopy');
  var qrFor='';
  function curTitle(){ var h=document.querySelector('h1.article-title'); return h?h.textContent:(document.title||''); }
  function curUrl(){ return location.href; }
  function buildShareLinks(){
    var t=curTitle(), u=curUrl(), et=encodeURIComponent(t), eu=encodeURIComponent(u);
    var set=function(id,href){ var el=document.getElementById(id); if(el) el.href=href; };
    set('shareWa','https://wa.me/?text='+encodeURIComponent(t+' '+u));
    set('shareFb','https://www.facebook.com/sharer/sharer.php?u='+eu);
    set('shareX','https://twitter.com/intent/tweet?text='+et+'&url='+eu);
    set('shareTg','https://t.me/share/url?url='+eu+'&text='+et);
    set('shareWb','https://service.weibo.com/share/share.php?url='+eu+'&title='+et);
    if(shareQr&&qrFor!==u){
      shareQr.src='https://api.qrserver.com/v1/create-qr-code/?size=180x180&data='+eu;
      shareQr.style.display='block'; qrFor=u;
    }
  }
  function closePanel(){ if(sharePanel) sharePanel.hidden=true; }
  if(shareBtn&&sharePanel){
    shareBtn.addEventListener('click',function(ev){
      ev.stopPropagation();
      var isMobile=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||'');
      if(isMobile&&navigator.share){
        navigator.share({title:curTitle(),text:curTitle(),url:curUrl()}).catch(function(){});
        return;
      }
      if(sharePanel.hidden){ buildShareLinks(); sharePanel.hidden=false; }
      else closePanel();
    });
    document.addEventListener('click',function(ev){
      if(sharePanel.hidden) return;
      if(sharePanel.contains(ev.target)||shareBtn.contains(ev.target)) return;
      closePanel();
    });
    document.addEventListener('keydown',function(ev){ if(ev.key==='Escape') closePanel(); });
    var shareClose=document.getElementById('shareClose');
    if(shareClose) shareClose.addEventListener('click',function(){ closePanel(); });
  }
  if(shareQr) shareQr.addEventListener('error',function(){ shareQr.style.display='none'; });
  if(shareCopyBtn) shareCopyBtn.addEventListener('click',function(){
    var u=curUrl();
    function done(){
      shareCopyBtn.setAttribute('data-copied','1');
      shareCopyBtn.textContent=SHARE_COPIED[LANG]||SHARE_COPIED.zh_hant;
      setTimeout(function(){ shareCopyBtn.removeAttribute('data-copied'); shareCopyBtn.textContent=SHARE_COPY[LANG]||SHARE_COPY.zh_hant; },2000);
    }
    function fallbackCopy(t){
      var ta=document.createElement('textarea'); ta.value=t; ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select();
      try{ document.execCommand('copy'); done(); }catch(e){}
      document.body.removeChild(ta);
    }
    if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(u).then(done,function(){ fallbackCopy(u); }); }
    else fallbackCopy(u);
  });
  setIcon(); setActive(); setLogo(); updatePubDate();
  fetch('/api/article?slug='+encodeURIComponent(aid)).then(function(r){ if(!r.ok) throw 0; return r.json(); }).then(function(j){
    window.__ADATA=j.article||null; apply(window.__ADATA);
  }).catch(function(){});
})();
`;

// Share previews (WhatsApp/Facebook) and search snippets only get a short
// excerpt (first paragraph or two, ~280 chars) — the full summary is
// the whole story, far too long for a card.
function shortDesc(s) {
  const t = (s || "").replace(/\s+/g, " ").trim();
  if (t.length <= 280) return t;
  const cut = t.slice(0, 280);
  const idx = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
  if (idx >= 40) return cut.slice(0, idx + 1);
  return cut + "…";
}

// X/Twitter share teaser: only a few dozen characters, so X cannot pull the
// long og:description into the post text. Cut at a sentence boundary when one
// falls in range, else ellipsis.
function shortTeaser(s) {
  const t = (s || "").replace(/\s+/g, " ").trim();
  if (t.length <= 80) return t;
  const cut = t.slice(0, 80);
  const idx = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
  if (idx >= 30) return cut.slice(0, idx + 1);
  return cut + "…";
}

function pageHTML(a, base) {
  const zhTitle = a.title.zh_hant || a.title.en || "";
  const zhSummary = a.summary.zh_hant || a.summary.en || "";
  const desc = shortDesc(zhSummary);
  const twDesc = shortTeaser(zhSummary);
  const tags = (a.tags.zh_hant || []).map((g) => `<button class="tag">#${esc(g)}</button>`).join("");
  const url = `${base}/a/${a.id}.html`;
  const canonicalUrl = CANONICAL_BASE + "/a/" + a.id + ".html";
  const img = a.image_url
    ? `<div class="article-hero"><img src="${esc(a.image_url)}" alt="" referrerpolicy="no-referrer" onerror="this.closest('.article-hero').remove()"></div>`
    : "";
  const caption = a.image_caption
    ? `<p style="font-size:13px;color:#888;margin:8px 0 0">${esc(a.image_caption)}</p>`
    : "";
  // Extra real photos, [{url, caption}] — rendered below the summary, each
  // with the same hero treatment as the main image. Absent for most articles.
  const extras = Array.isArray(a.extra_images) ? a.extra_images : [];
  const extrasHtml = extras.map((e) => {
    const u = e && typeof e.url === "string" ? esc(e.url) : "";
    if (!u) return "";
    const cap = e.caption
      ? `<p style="font-size:13px;color:#888;margin:8px 0 0">${esc(e.caption)}</p>` : "";
    return `<div class="article-hero" style="margin-top:16px"><img src="${u}" alt="" referrerpolicy="no-referrer" onerror="this.closest('.article-hero').remove()"></div>${cap}`;
  }).join("\n");
  const ogImage = `<meta property="og:image" content="${esc(a.image_url || "https://www.hkcnexpress.com/assets/og-image.jpg")}">\n`;
  const footer = esc(a.footer_note || STANDARD_FOOTER);
  const footerIsStandard = !a.footer_note;
  const srcName = esc(a.source?.name || "");
  const srcUrl = esc(a.source?.url || "");
  return `<!DOCTYPE html>
<html lang="zh-Hant" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(zhTitle)} | 中港新聞速報</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="中港新聞速報 HK-China News Express">
<meta property="og:title" content="${esc(zhTitle)}">
<meta property="og:description" content="${esc(twDesc)}">
${ogImage}<meta property="og:url" content="${esc(url)}">
<link rel="canonical" href="${esc(canonicalUrl)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:description" content="${esc(twDesc)}">
<link rel="icon" href="../assets/logo-light.png">
<link rel="stylesheet" href="../assets/style.css">
<style>
.share-panel{border:1px solid #bbb;border-radius:12px;padding:14px 16px;margin:0 0 20px;max-width:480px}
.share-panel[hidden]{display:none}
.share-panel-head{display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:10px}
.share-panel-head button{background:none;border:0;font-size:16px;cursor:pointer;color:inherit;padding:2px 6px}
.share-grid{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.share-item{padding:8px 14px;border:1px solid #bbb;border-radius:999px;text-decoration:none;color:inherit;font-size:14px;white-space:nowrap}
.share-item:hover{border-color:#888}
.share-wechat{text-align:center;margin:4px 0 12px}
.share-wechat img{display:block;margin:0 auto}
.share-wechat p{font-size:13px;color:#888;margin:8px 0 0}
</style>
<script>try{var _t=localStorage.getItem("hks_theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=_t;}catch(e){}
function logoFallback(){var b=document.getElementById("brandName");if(b)b.style.display="flex";["logoLight","logoDark"].forEach(function(id){var e=document.getElementById(id);if(e)e.style.display="none";});}</script>
<!-- Vercel Web Analytics: window.va stub + script. This is exactly what
     @vercel/analytics v2 inject() does in production (it loads
     /_vercel/insights/script.js); no npm package is needed for a
     no-build static site. -->
<script>
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
</script>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<header class="topbar">
  <a class="brand" href="../" aria-label="home">
    <img id="logoLight" class="logo-img" src="../assets/logo-light.png" alt="中港新聞速報 HK-China News Express" onerror="logoFallback()">
    <img id="logoDark" class="logo-img" src="../assets/logo-dark.png" alt="中港新聞速報 HK-China News Express" style="display:none" onerror="logoFallback()">
    <span class="brand-name" id="brandName" style="display:none"><strong>中港新聞速報</strong><small>HK-CHINA NEWS EXPRESS</small></span>
  </a>
  <div class="controls">
    <div class="lang-switch" role="group" aria-label="language"><button data-lang="en">EN</button><button data-lang="zh_hant">繁</button><button data-lang="zh_hans">简</button></div>
    <button id="themeBtn" class="icon-btn" aria-label="theme">🌙</button>
  </div>
</header>
<main class="article-wrap">
${img}
${caption}  <div class="card-top"><span class="cat-tag" id="catTag" data-cat="${esc(a.category)}">${esc(CATS_ZH[a.category] || a.category)}</span><span id="pubDate" data-ts="${esc(a.published_at)}">${esc(fmtFullDateHant(a.published_at))}</span></div>
  <h1 class="article-title">${esc(zhTitle)}</h1>
  <p class="lead article-summary">${esc(zhSummary)}</p>
${extrasHtml}  <div class="tags article-tags">${tags}</div>
  <div style="margin:20px 0;display:flex;gap:10px;flex-wrap:wrap">
    ${srcUrl ? `<a class="abtn primary" style="font-size:15px;padding:10px 22px" href="${srcUrl}" target="_blank" rel="noopener" id="readOrig">閱讀原文 →</a>` : ""}
    <button class="abtn" style="font-size:15px;padding:10px 18px" type="button" id="shareBtn">分享</button>
  </div>
  <div id="sharePanel" class="share-panel" hidden>
    <div class="share-panel-head"><span id="sharePanelTitle">分享這篇文章</span><button type="button" id="shareClose" aria-label="close">✕</button></div>
    <div class="share-grid">
      <a class="share-item" id="shareWa" target="_blank" rel="noopener">WhatsApp</a>
      <a class="share-item" id="shareFb" target="_blank" rel="noopener">Facebook</a>
      <a class="share-item" id="shareX" target="_blank" rel="noopener">X</a>
      <a class="share-item" id="shareTg" target="_blank" rel="noopener">Telegram</a>
      <a class="share-item" id="shareWb" target="_blank" rel="noopener">微博</a>
    </div>
    <div class="share-wechat">
      <img id="shareQr" alt="WeChat QR code" width="180" height="180" style="display:none">
      <p id="shareWechatHint">用微信掃一掃分享</p>
    </div>
    <button class="abtn" id="shareCopy" type="button">複製連結</button>
  </div>
</main>
<footer><p id="pageFooter"${footerIsStandard ? ' data-standard="1"' : ''}>${footer}</p></footer>
<script>${LANG_SCRIPT}</script>
</body>
</html>
`;
}

module.exports = async (req, res) => {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ ok: false, error: "method not allowed" });
    return;
  }
  const slug = String((req.query || {}).slug || "").trim();
  if (!slug) { res.status(400).send("missing slug"); return; }
  try {
    const a = await getArticle(slug);
    if (!a) { res.status(404).send("not found"); return; }
    setCache(res, 60);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(pageHTML(a, siteUrl(req)));
  } catch (e) {
    res.status(500).send(String(e.message || e).slice(0, 200));
  }
};
