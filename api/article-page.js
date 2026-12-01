// GET /api/article-page?slug=<id> — full article HTML, server-rendered so that
// og:title / og:description / og:image / og:url are in the first HTML (social
// sharing and Google need this; client-side JS cannot do it).
// Rewrites in vercel.json map /a/<id>.html here, so article URLs do not change.
// Template replicates the live static a/*.html pages: same classes, same
// header, same language-switch script (adapted to fetch /api/article).
"use strict";
const { getArticle, listArticles, setCache } = require("../lib/data");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

const CATS_ZH = {hk:"港聞",china:"中國",world:"國際",finance:"財經",tech:"科技",entertainment:"娛樂",others:"副刊",columns:"名人專欄"};

const STANDARD_FOOTER = "摘要由本站重新編寫，圖片版權歸原新聞機構所有。";

// UI strings that follow the language switcher (title/summary/tags already do
// via /api/article). Source names arrive from the DB as one string, so known
// sources are mapped here; anything unlisted falls back to the stored name.
const READ_ORIG = { en: "Read original \u2192", zh_hant: "閱讀原文 \u2192", zh_hans: "阅读原文 \u2192" };
// Share button: one button, not ten. Tapping it opens a small panel on
// mobile and desktop alike (2026-12-01, #168: mobile used to jump straight
// to the system share sheet, which hid the share-poster button). The panel
// has direct links — WhatsApp, Facebook, X, Telegram, Weibo
// (service.weibo.com share URL) — WeChat (QR code scanned with the phone —
// WeChat has no web share URL), copy link, a system-share button
// (navigator.share, only when the browser has it) and a "🖼 分享海報"
// button that draws a 900x1240 canvas poster (cover / brand block, full
// title, QR code of this article's URL, site name) and shows it as an
// <img> to long-press-save. All client-side in api/article-page.js.
const SHARE_BTN = { en: "Share", zh_hant: "分享", zh_hans: "分享" };
const SHARE_PANEL_TITLE = { en: "Share this article", zh_hant: "分享這篇文章", zh_hans: "分享这篇文章" };
const SHARE_COPY = { en: "Copy link", zh_hant: "複製連結", zh_hans: "复制链接" };
const SHARE_COPIED = { en: "Copied", zh_hant: "已複製", zh_hans: "已复制" };
const SHARE_WECHAT_HINT = { en: "Scan with WeChat to share", zh_hant: "用微信掃一掃分享", zh_hans: "用微信扫一扫分享" };
// Share poster (2026-12-01, #168, Ktalk-style 900x1240, owner decision):
// canvas poster = cover on top (no cover: brand colour + site logo, never
// blank, never an AI image), full title in the middle (current language,
// never truncated), QR code of this article's own URL + scan line, site
// name at the bottom. The cover is fetched through the same-origin /r2/
// path as a blob (the R2 hosts send no CORS headers, so a direct
// crossOrigin draw would taint the canvas); the QR comes from api.qrserver
// (Access-Control-Allow-Origin: *), so it draws cleanly.
const SHARE_POSTER_BTN = { en: "🖼 Share poster", zh_hant: "🖼 分享海報", zh_hans: "🖼 分享海报" };
const SHARE_SYSTEM = { en: "System share", zh_hant: "系統分享", zh_hans: "系统分享" };
const POSTER_GENERATING = { en: "Generating…", zh_hant: "生成緊…", zh_hans: "生成中…" };
const POSTER_HINT = { en: "Long-press to save the image, then share it to WeChat", zh_hant: "長按儲存圖片，再發去微信", zh_hans: "长按保存图片，再发去微信" };
const POSTER_DOWNLOAD = { en: "Download image", zh_hant: "下載圖片", zh_hans: "下载图片" };
const POSTER_SCAN = { en: "Scan to read", zh_hant: "微信掃一掃睇全文", zh_hans: "微信扫一扫看全文" };
const POSTER_FAILED = { en: "Poster failed to generate, please try again", zh_hant: "海報生成失敗，請再試一次", zh_hans: "海报生成失败，请再试一次" };
const POSTER_R2_HOST = "images.hkcnexpress.com";
const POSTER_BRAND = "#d8232a";
const POSTER_LOGO = "/assets/logo-light.png";
const POSTER_LOGO_ON_WHITE = true;
const POSTER_FOOTER = "港速報";
const POSTER_BRAND_NAME = "港速報";
const POSTER_BRAND_DOMAIN = "hkcnexpress.com";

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
  var SHARE_POSTER_BTN=${JSON.stringify(SHARE_POSTER_BTN)};
  var SHARE_SYSTEM=${JSON.stringify(SHARE_SYSTEM)};
  var POSTER_GENERATING=${JSON.stringify(POSTER_GENERATING)};
  var POSTER_HINT=${JSON.stringify(POSTER_HINT)};
  var POSTER_DOWNLOAD=${JSON.stringify(POSTER_DOWNLOAD)};
  var POSTER_SCAN=${JSON.stringify(POSTER_SCAN)};
  var POSTER_FAILED=${JSON.stringify(POSTER_FAILED)};
  var POSTER_R2_HOST=${JSON.stringify(POSTER_R2_HOST)};
  var POSTER_BRAND=${JSON.stringify(POSTER_BRAND)};
  var POSTER_LOGO=${JSON.stringify(POSTER_LOGO)};
  var POSTER_LOGO_ON_WHITE=${JSON.stringify(POSTER_LOGO_ON_WHITE)};
  var POSTER_FOOTER=${JSON.stringify(POSTER_FOOTER)};
  var POSTER_BRAND_NAME=${JSON.stringify(POSTER_BRAND_NAME)};
  var POSTER_BRAND_DOMAIN=${JSON.stringify(POSTER_BRAND_DOMAIN)};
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
    var spb=document.getElementById('sharePosterBtn');
    if(spb&&!posterBusy) spb.textContent=SHARE_POSTER_BTN[LANG]||SHARE_POSTER_BTN.zh_hant;
    var ssys=document.getElementById('shareSystem');
    if(ssys) ssys.textContent=SHARE_SYSTEM[LANG]||SHARE_SYSTEM.zh_hant;
    var ph=document.getElementById('posterHint');
    if(ph) ph.textContent=POSTER_HINT[LANG]||POSTER_HINT.zh_hant;
    var pdl=document.getElementById('posterDownload');
    if(pdl) pdl.textContent=POSTER_DOWNLOAD[LANG]||POSTER_DOWNLOAD.zh_hant;
    var perr=document.getElementById('posterErr');
    if(perr) perr.textContent=POSTER_FAILED[LANG]||POSTER_FAILED.zh_hant;
    // A poster generated in another language has a stale title — clear it.
    var pr=document.getElementById('posterResult');
    if(pr) pr.hidden=true;
    if(perr) perr.hidden=true;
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
    if(posterSysBtn) posterSysBtn.style.display=navigator.share?'':'none';
  }
  function closePanel(){ if(sharePanel) sharePanel.hidden=true; }
  if(shareBtn&&sharePanel){
    // 2026-12-01 (#168): Share always opens the panel — on mobile too —
    // so the "🖼 分享海報" button is reachable everywhere. System share
    // (navigator.share) is a button inside the panel instead of a shortcut.
    shareBtn.addEventListener('click',function(ev){
      ev.stopPropagation();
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
  // ---- Share poster (2026-12-01, #168; Ktalk-style 900x1240) ----
  var posterBtn=document.getElementById('sharePosterBtn');
  var posterResult=document.getElementById('posterResult');
  var posterImg=document.getElementById('posterImg');
  var posterHint=document.getElementById('posterHint');
  var posterDl=document.getElementById('posterDownload');
  var posterErr=document.getElementById('posterErr');
  var posterSysBtn=document.getElementById('shareSystem');
  var posterBusy=false;
  var POSTER_FONT='"Noto Sans TC","PingFang HK","PingFang SC","Microsoft JhengHei","Microsoft YaHei",sans-serif';
  function isMobileUA(){ return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||''); }
  function posterUrl(){ return location.origin+location.pathname; }
  function loadBlobImg(u){
    return fetch(u,{credentials:'same-origin'}).then(function(r){ if(!r.ok) throw new Error('http '+r.status); return r.blob(); }).then(function(b){
      return new Promise(function(res,rej){ var o=URL.createObjectURL(b); var im=new Image();
        im.onload=function(){ URL.revokeObjectURL(o); res(im); };
        im.onerror=function(){ URL.revokeObjectURL(o); rej(new Error('img')); };
        im.src=o; });
    });
  }
  function loadAnonImg(u){
    return new Promise(function(res,rej){ var im=new Image(); im.crossOrigin='anonymous';
      im.onload=function(){ res(im); }; im.onerror=function(){ rej(new Error('img')); }; im.src=u; });
  }
  function r2Path(u){
    if(!u) return '';
    if(u.indexOf('/r2/')===0) return u;
    var p='https://'+POSTER_R2_HOST+'/';
    if(u.indexOf(p)===0) return '/r2/'+u.slice(p.length);
    if(u.charAt(0)==='/') return u;
    return '';
  }
  function wrapLines(ctx,t,maxW){
    var ch=String(t).split(''),ls=[],ln='';
    for(var i=0;i<ch.length;i++){ var s=ln+ch[i];
      if(ctx.measureText(s).width>maxW&&ln){ ls.push(ln); ln=ch[i]; } else { ln=s; } }
    if(ln) ls.push(ln);
    return ls;
  }
  function fitTitle(ctx,t,maxW){
    var sizes=[56,52,48,44,40,36,32,28],i;
    for(i=0;i<sizes.length;i++){
      ctx.font='700 '+sizes[i]+'px '+POSTER_FONT;
      var ls=wrapLines(ctx,t,maxW);
      if(ls.length<=5&&ls.length*Math.round(sizes[i]*1.35)<=330) return {size:sizes[i],lines:ls};
    }
    ctx.font='700 28px '+POSTER_FONT;
    return {size:28,lines:wrapLines(ctx,t,maxW).slice(0,5)};
  }
  function roundRectPath(x,px,py,pw,ph,pr){
    x.beginPath();
    x.moveTo(px+pr,py);
    x.arcTo(px+pw,py,px+pw,py+ph,pr);
    x.arcTo(px+pw,py+ph,px,py+ph,pr);
    x.arcTo(px,py+ph,px,py,pr);
    x.arcTo(px,py,px+pw,py,pr);
    x.closePath();
  }
  function drawCoverFit(x,img){
    var s=Math.max(900/img.width,560/img.height);
    var w=900/s,h=560/s;
    var sx=(img.width-w)/2,sy=(img.height-h)*0.25;
    x.drawImage(img,sx,sy,w,h,0,0,900,560);
  }
  function drawBrandBlock(x,logo){
    x.fillStyle=POSTER_BRAND; x.fillRect(0,0,900,560);
    x.textAlign='center'; x.textBaseline='alphabetic';
    if(logo){
      if(POSTER_LOGO_ON_WHITE){
        var lw=620,lh=lw*logo.height/logo.width;
        roundRectPath(x,90,110,720,340,28); x.fillStyle='#ffffff'; x.fill();
        x.drawImage(logo,(900-lw)/2,110+(340-lh)/2,lw,lh);
        x.fillStyle='rgba(255,255,255,0.92)'; x.font='400 30px '+POSTER_FONT;
        x.fillText(POSTER_BRAND_DOMAIN,450,505);
      } else {
        var lw2=560,lh2=lw2*logo.height/logo.width;
        x.drawImage(logo,(900-lw2)/2,280-lh2/2-40,lw2,lh2);
        x.fillStyle='rgba(255,255,255,0.92)'; x.font='400 30px '+POSTER_FONT;
        x.fillText(POSTER_BRAND_DOMAIN,450,280+lh2/2+5);
      }
    } else {
      x.fillStyle='#ffffff'; x.font='700 110px '+POSTER_FONT;
      x.fillText(POSTER_BRAND_NAME,450,270);
      x.fillStyle='rgba(255,255,255,0.85)'; x.font='400 34px '+POSTER_FONT;
      x.fillText(POSTER_BRAND_DOMAIN,450,340);
    }
    x.textAlign='left';
  }
  function makePoster(){
    if(posterBusy) return;
    posterBusy=true;
    if(posterBtn){ posterBtn.disabled=true; posterBtn.textContent=POSTER_GENERATING[LANG]||POSTER_GENERATING.zh_hant; }
    if(posterErr) posterErr.hidden=true;
    var title=curTitle(), url=posterUrl();
    var hero=document.querySelector('.article-hero img');
    var coverSrc=hero?(hero.getAttribute('src')||''):'';
    var rp=r2Path(coverSrc);
    var coverP;
    if(rp){ coverP=loadBlobImg(rp).catch(function(){ return loadAnonImg(coverSrc).catch(function(){ return null; }); }); }
    else if(coverSrc){ coverP=loadAnonImg(coverSrc).catch(function(){ return null; }); }
    else { coverP=Promise.resolve(null); }
    var qrUrl='https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data='+encodeURIComponent(url);
    var qrP=loadAnonImg(qrUrl).catch(function(){ return null; });
    var logoP=loadBlobImg(POSTER_LOGO).catch(function(){ return null; });
    Promise.all([coverP,qrP,logoP]).then(function(rs){
      var cover=rs[0],qr=rs[1],logo=rs[2];
      var cv=document.createElement('canvas'); cv.width=900; cv.height=1240;
      var x=cv.getContext('2d');
      x.fillStyle='#ffffff'; x.fillRect(0,0,900,1240);
      if(cover){ try{ drawCoverFit(x,cover); }catch(e){ drawBrandBlock(x,logo); } }
      else { drawBrandBlock(x,logo); }
      var fit=fitTitle(x,title,900-128);
      var lh=Math.round(fit.size*1.35);
      var blockH=fit.lines.length*lh;
      var ty=600+(340-blockH)/2+fit.size;
      x.fillStyle='#191c20'; x.textAlign='left'; x.textBaseline='alphabetic';
      x.font='700 '+fit.size+'px '+POSTER_FONT;
      for(var i=0;i<fit.lines.length;i++){ x.fillText(fit.lines[i],64,ty+i*lh); }
      var qy=950;
      if(qr){ try{ x.drawImage(qr,350,qy,200,200); }catch(e){ qr=null; } }
      if(!qr){
        x.fillStyle='#191c20'; x.font='400 26px '+POSTER_FONT; x.textAlign='center';
        x.fillText(url,450,qy+100);
      }
      x.fillStyle='#555555'; x.font='400 30px '+POSTER_FONT; x.textAlign='center';
      x.fillText(POSTER_SCAN[LANG]||POSTER_SCAN.zh_hant,450,1185);
      x.fillStyle=POSTER_BRAND; x.font='700 30px '+POSTER_FONT;
      x.fillText(POSTER_FOOTER,450,1225);
      x.textAlign='left';
      var du;
      try{ du=cv.toDataURL('image/png'); }catch(e){ throw new Error('export'); }
      posterImg.src=du;
      if(posterDl){
        posterDl.href=du;
        posterDl.download='poster-'+(location.pathname.split('/').pop().replace(/\.html$/,'')||'article')+'.png';
      }
      posterResult.hidden=false;
      if(posterImg.decode){ try{ posterImg.decode().catch(function(){}); }catch(e){} }
    }).catch(function(){
      if(posterErr) posterErr.hidden=false;
    }).then(function(){
      posterBusy=false;
      if(posterBtn){ posterBtn.disabled=false; posterBtn.textContent=SHARE_POSTER_BTN[LANG]||SHARE_POSTER_BTN.zh_hant; }
    });
  }
  if(posterBtn) posterBtn.addEventListener('click',function(){ makePoster(); });
  if(posterSysBtn) posterSysBtn.addEventListener('click',function(){
    if(navigator.share) navigator.share({title:curTitle(),text:curTitle(),url:curUrl()}).catch(function(){});
  });
  if(posterDl&&isMobileUA()) posterDl.style.display='none';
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

// ---- #180 (2026-12-01): Google 收錄修正 ----
// Item 3 — NewsArticle JSON-LD. Dates are Hong Kong wall time (+08:00).
// The articles table has no updated_at column, so dateModified is the
// publish time (the record's only timestamp — nothing invented). The cover
// image is absolute; imageless articles omit image entirely.
function hktIso(iso) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19) + "+08:00";
}
function jsonLd(a, canonicalUrl) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: a.title.zh_hant || a.title.en || "",
    datePublished: hktIso(a.published_at),
    dateModified: hktIso(a.published_at),
    publisher: { "@type": "Organization", name: "中港新聞速報", url: CANONICAL_BASE },
    mainEntityOfPage: { "@type": "WebPage", "@id": canonicalUrl },
    inLanguage: "zh-Hant",
  };
  const img = a.image_url || "";
  if (img) ld.image = img.startsWith("/") ? CANONICAL_BASE + img : img;
  if (!ld.datePublished) delete ld.datePublished;
  if (!ld.dateModified) delete ld.dateModified;
  return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
}

// Item 2 (article page) — 「相關文章／最新文章」5–8 條真連結，同分類優先，
// 唔夠就用最新文章補夠數。標題用繁體（頁面預設語言）；連結用絕對路徑。
async function getRelated(a) {
  try {
    const pick = (list) => (list || []).filter((x) => x && x.id !== a.id);
    const same = pick((await listArticles({ category: a.category, limit: 8, page: 1 })).articles);
    if (same.length >= 5) return { heading: "相關文章", items: same.slice(0, 8) };
    const latest = pick((await listArticles({ limit: 8, page: 1 })).articles);
    const merged = [...same];
    for (const x of latest) if (!merged.some((m) => m.id === x.id)) merged.push(x);
    return { heading: same.length ? "相關文章" : "最新文章", items: merged.slice(0, 8) };
  } catch (e) {
    return { heading: "", items: [] };
  }
}
function relatedHtml(related) {
  if (!related.items.length) return "";
  const lis = related.items.map((x) =>
    `<li><a href="/a/${esc(x.id)}.html">${esc(x.title.zh_hant || x.title.en || "")}</a></li>`).join("\n    ");
  return `<section class="related-links">
    <h2>${esc(related.heading)}</h2>
    <ul>
    ${lis}
    </ul>
  </section>`;
}

function pageHTML(a, related) {
  const zhTitle = a.title.zh_hant || a.title.en || "";
  const zhSummary = a.summary.zh_hant || a.summary.en || "";
  const desc = shortDesc(zhSummary);
  const twDesc = shortTeaser(zhSummary);
  const tags = (a.tags.zh_hant || []).map((g) => `<button class="tag">#${esc(g)}</button>`).join("");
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
${ogImage}<meta property="og:url" content="${esc(canonicalUrl)}">
<link rel="canonical" href="${esc(canonicalUrl)}">
${jsonLd(a, canonicalUrl)}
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
.poster-row{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.poster-btn{flex:1;padding:10px 14px;border:1px solid #bbb;border-radius:999px;background:transparent;color:inherit;font-size:14px;cursor:pointer;white-space:nowrap}
.poster-btn.primary{background:#d8232a;border-color:#d8232a;color:#fff;font-weight:700}
.poster-btn:disabled{opacity:.6;cursor:default}
.poster-result{margin:4px 0 12px;text-align:center}
.poster-result[hidden]{display:none}
.poster-result img{display:block;width:100%;max-width:420px;margin:0 auto;border:1px solid #ddd;border-radius:8px}
.poster-result p{font-size:13px;color:#888;margin:8px 0}
.poster-result .abtn{display:inline-block;margin-top:2px}
.poster-err{font-size:13px;color:#d8232a;text-align:center;margin:0 0 12px}
.poster-err[hidden]{display:none}
.related-links{margin:28px 0 8px}
.related-links h2{font-size:18px;margin:0 0 10px}
.related-links ul{margin:0;padding-left:20px;line-height:1.9}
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
    <div class="poster-row">
      <button class="poster-btn primary" id="sharePosterBtn" type="button">🖼 分享海報</button>
      <button class="poster-btn" id="shareSystem" type="button" style="display:none">系統分享</button>
    </div>
    <div class="poster-result" id="posterResult" hidden>
      <img id="posterImg" alt="分享海報">
      <p id="posterHint">長按儲存圖片，再發去微信</p>
      <a class="abtn" id="posterDownload" download>下載圖片</a>
    </div>
    <p class="poster-err" id="posterErr" hidden>海報生成失敗，請再試一次</p>
    <div class="share-wechat">
      <img id="shareQr" alt="WeChat QR code" width="180" height="180" style="display:none">
      <p id="shareWechatHint">用微信掃一掃分享</p>
    </div>
    <button class="abtn" id="shareCopy" type="button">複製連結</button>
  </div>
${relatedHtml(related)}</main>
<footer><p id="pageFooter"${footerIsStandard ? ' data-standard="1"' : ''}>${footer}</p></footer>
<script>${LANG_SCRIPT}</script>
</body>
</html>
`;
}


// ---- Homepage server list (#180 item 2) ----
// The shell below is a verbatim copy of index.html (same header/toolbar/
// footer, same assets/app.js) — only #cards is pre-filled with the newest
// 30 articles. Keep in sync with index.html when the layout changes; the
// only intentional difference is the server-rendered list. assets/app.js
// render() replaces #cards on load with the same markup, so the page looks
// identical with JS on, and Google/curl sees real links with JS off. Card
// links use absolute /a/ paths so a plain curl count of <a href="/a/
// finds them. The relative time is computed at request time (the page is
// cached 60s); the browser refreshes it afterwards, same as today.
function fmtTimeRelHant(iso) {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return (iso || "").slice(0, 16).replace("T", " ");
  const base = new Intl.DateTimeFormat("zh-HK", { timeZone: "Asia/Hong_Kong", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  const ms = Date.now() - d.getTime();
  if (Number.isNaN(ms)) return base;
  if (ms < 60000) return base + " · 剛剛";
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return base + " · " + mins + " 分鐘前";
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return base + " · " + hrs + " 小時前";
  return base;
}

function homeCardHTML(a) {
  const thumb = a.image_url
    ? `<a class="thumb" href="/a/${esc(a.id)}.html"><img src="${esc(a.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.closest('.thumb').remove()"></a>`
    : "";
  const tags = (a.tags.zh_hant || []).map((g) => `<button class="tag" data-tag="${esc(g)}">#${esc(g)}</button>`).join("");
    const src = a.source && typeof a.source === "object" ? a.source.name : a.source;
    const srcU = a.source && typeof a.source === "object" ? a.source.url : a.source_url;
  return `<article class="card" id="a-${esc(a.id)}">
    ${thumb}
    <div class="card-body">
      <div class="card-top"><span class="cat-tag">${esc(CATS_ZH[a.category] || "副刊")}</span><span class="pub-time" data-ts="${esc(a.published_at)}">${esc(fmtTimeRelHant(a.published_at))}</span></div>
      <h2 class="card-title"><a href="/a/${esc(a.id)}.html">${esc(a.title.zh_hant || a.title.en || "")}</a></h2>
      <p class="card-summary">${esc(a.summary.zh_hant || a.summary.en || "")}</p>
      <div class="tags">${tags}</div>
      <div class="card-foot">
        <span class="src">${esc(src || "")}</span>
        <span class="actions">
          ${srcU ? `<a class="abtn primary" href="${esc(srcU)}" target="_blank" rel="noopener">閱讀原文 →</a>` : ""}
          <button class="abtn" data-share="open" data-id="${esc(a.id)}" aria-label="share">⤴</button>
        </span>
      </div>
    </div>
  </article>`;
}
const HOME_SHELL = `<!DOCTYPE html>
<html lang="zh-Hant" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>中港新聞速報 | HK-China News Express</title>
<meta name="description" content="香港及中國綜合新聞，每小時更新。Hong Kong & China general news, updated hourly.">
<meta property="og:site_name" content="中港新聞速報 HK-China News Express">
<meta property="og:type" content="website">
<meta property="og:title" content="中港新聞速報 | HK-China News Express">
<meta property="og:description" content="香港及中國綜合新聞，每小時更新。Hong Kong & China general news, updated hourly.">
<meta property="og:image" content="https://www.hkcnexpress.com/assets/og-image.jpg">
<meta property="og:url" content="https://www.hkcnexpress.com/">
<link rel="icon" href="assets/favicon.png">
<link rel="stylesheet" href="assets/style.css">
<!-- Canonical: this page is served from apex and www; www is the primary host (same reason as the article pages — see api/article-page.js). -->
<link rel="canonical" href="https://www.hkcnexpress.com/">
<script>
function logoFallback(){var b=document.getElementById("brandName");if(b)b.style.display="flex";["logoLight","logoDark"].forEach(function(id){var e=document.getElementById(id);if(e)e.style.display="none";});}
</script>
<!-- Vercel Web Analytics: window.va stub (exactly what @vercel/analytics
     v2 inject() does first). The script tag below is the Speed Insights tag
     already on this page; @vercel/analytics v2 inject() loads the same
     /_vercel/insights/script.js in production, so one tag serves both. -->
<script>
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
</script>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<header class="topbar">
  <a class="brand" href="./" aria-label="home">
    <img id="logoLight" class="logo-img" src="assets/logo-light.png" alt="中港新聞速報 HK-China News Express" onerror="logoFallback()">
    <img id="logoDark" class="logo-img" src="assets/logo-dark.png" alt="中港新聞速報 HK-China News Express" style="display:none" onerror="logoFallback()">
    <span class="brand-name" id="brandName" style="display:none"><strong data-i18n="siteName">中港新聞速報</strong><small>HK-CHINA NEWS EXPRESS</small></span>
  </a>
  <div class="controls">
    <div class="lang-switch" role="group" aria-label="language">
      <button data-lang="en">EN</button><button data-lang="zh_hant">繁</button><button data-lang="zh_hans">简</button>
    </div>
    <button id="themeBtn" class="icon-btn" aria-label="theme">🌙</button>
  </div>
</header>

<main>
  <section class="toolbar">
    <input id="search" class="searchbar" data-i18n-ph="search" placeholder="搜尋新聞、標籤、球隊…" autocomplete="off">
    <div id="catChips" class="chips"></div>
    <div id="dateChips" class="chips"></div>
  </section>
  <div id="meta" class="meta"></div>
  <section id="cards" class="cards"><!--SERVER_CARDS--></section>
  <p id="empty" class="empty" hidden data-i18n="noResult"></p>
  <div class="loadmore"><button id="loadMore" class="btn ghost" data-i18n="loadMore" hidden></button></div>
</main>

<footer>
  <p data-i18n="footer"></p>
  <p style="margin-top:6px">中港新聞速報 · HK-China News Express</p>
</footer>

<div id="toast" class="toast"></div>
<script src="assets/app.js"></script>
</body>
</html>
`;
function homeHTML(articles) {
  const cards = (articles || []).map(homeCardHTML).join("\n");
  return HOME_SHELL.replace("<!--SERVER_CARDS-->", cards);
}

module.exports = async (req, res) => {
  // #180 item 1: Bella 驗收用 `curl -I`，HEAD 要似 GET 咁回 200（只回
  // headers，唔回 body），唔係 405。GET 行為不變。
  const isHead = req.method === "HEAD";
  if (req.method !== "GET" && !isHead) {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ ok: false, error: "method not allowed" });
    return;
  }
  const sendHtml = (html) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(isHead ? "" : html);
  };
  // Homepage (?home=1 via the vercel.json "/" rewrite, #180 item 2): the
  // same shell index.html used to be, but #cards is pre-filled with the
  // newest 30 articles as real <a href> links so curl/Google sees them
  // without JS. No new function — the app is at the 12-function Hobby limit.
  // NOTE: index.html was deleted in the same round — a static file at "/"
  // shadows the rewrite, so the server list never fired (verified live:
  // "/" returned the static shell byte-for-byte, 0 links). HOME_SHELL is
  // now the only homepage copy; keep it in sync when the layout changes.
  if (req.query && req.query.home === "1") {
    try {
      const { articles } = await listArticles({ limit: 30, page: 1 });
      setCache(res, 60);
      sendHtml(homeHTML(articles));
    } catch (e) {
      // DB 唔到都唔好 500：出空殼等 assets/app.js 喺瀏覽器補 render，
      // 同以前靜態 index.html 一樣有得睇。
      setCache(res, 60);
      sendHtml(homeHTML([]));
    }
    return;
  }
  const slug = String((req.query || {}).slug || "").trim();
  if (!slug) { res.status(400).send("missing slug"); return; }
  try {
    const a = await getArticle(slug);
    if (!a) { res.status(404).send("not found"); return; }
    const related = await getRelated(a);
    setCache(res, 60);
    sendHtml(pageHTML(a, related));
  } catch (e) {
    res.status(500).send(String(e.message || e).slice(0, 200));
  }
};
