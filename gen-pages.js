// Revision 7 generator + revision 18 share buttons + revision 19:
// Revision 32: Used Cars — /used/ listing + /used/<slug>/ details (EN+AR)
// from SR_USED_CARS in index.html (real stock only, cash, WhatsApp
// 66995777, no financing copy), mirrored under /ar/used/, in sitemap.
//  - Arabic static pages under /ar/cars/<slug>/ and /ar/brands/<slug>/
//    (names/specs from the SPA's SR_AR / SR_SPEC_AR strings), hreflang
//    pairing EN<->AR in both heads, sitemap lists both languages.
//  - Brochure button now reads the catalog's brochures[] array (the old
//    singular c.brochure field never existed — static pages showed none).
//  - Wikimedia Commons attribution line on On-request car galleries.
const fs = require('fs');
const path = require('path');
const ROOT = process.env.HOME + '/workspace/majestic-website-repo';
const SITE = 'https://majestic-auction.onrender.com';
const g = {};
new Function('window', fs.readFileSync(path.join(ROOT, 'catalog.js'), 'utf8'))(g);

// inline cars/brands/logos + the SPA's Arabic strings, from index.html
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
function grab(name) {
  const i = html.indexOf('const ' + name + '=');
  if (i < 0) throw new Error('not found in index.html: ' + name);
  let j = i + name.length + 7; // past 'const NAME='
  while (html[j] === ' ') j++;
  const open = html[j];
  const close = open === '[' ? ']' : '}';
  let depth = 0, inStr = null, esc2 = false;
  for (let k = j; k < html.length; k++) {
    const ch = html[k];
    if (inStr) {
      if (esc2) esc2 = false;
      else if (ch === '\\') esc2 = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth === 0) return new Function('return (' + html.slice(j, k + 1) + ')')(); }
  }
  throw new Error('unbalanced literal for ' + name);
}
const SR_CARS = grab('SR_CARS');
const SR_AR = grab('SR_AR');
const SR_SPEC_AR = grab('SR_SPEC_AR');
const SR_AR_NAMES = grab('SR_AR_NAMES');
/* revision 32: used stock lives inline in index.html as SR_USED_CARS */
const SR_USED = grab('SR_USED_CARS');
/* revision 24: merge the On-request Arabic dictionary from catalog.js */
if (g.SR_AR_NAMES_OR) Object.assign(SR_AR_NAMES, g.SR_AR_NAMES_OR);
const cars = [...SR_CARS];
for (const c of g.SR_CATALOG || []) if (!cars.some(x => x.id === c.id)) cars.push(c);
const brands = [...new Set(cars.map(c => c.brand))].sort();

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/* The shipped slug scheme (identical to the SPA's srSlugMap and the
   rev7/rev18 generator): a slug-shaped id IS the slug; otherwise
   brand-model-year; trim appended only on collision, then the id. */
const slugifySpa = t => String(t).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const usedSlugs = new Set();
function carSlug(c) {
  let s = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(c.id) ? c.id : slugifySpa(c.brand + ' ' + c.model + ' ' + c.year);
  if (usedSlugs.has(s)) s = s + '-' + slugifySpa(c.trim || c.id);
  if (usedSlugs.has(s)) s = s + '-' + c.id;
  usedSlugs.add(s);
  return s;
}
for (const c of cars) c._slug = carSlug(c); // assigned once, in merge order
/* revision 32: used cars get their own slug space under /used/ — the
   same algorithm as carSlug but resolved only among used cars, and it
   matches the SPA's srUsedSlugMap exactly. */
const usedSlugSet = new Set();
function usedSlug(c) {
  let s = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(c.id) ? c.id : slugifySpa(c.brand + ' ' + c.model + ' ' + c.year);
  if (usedSlugSet.has(s)) s = s + '-' + slugifySpa(c.trim || c.id);
  if (usedSlugSet.has(s)) s = s + '-' + c.id;
  usedSlugSet.add(s);
  return s;
}
for (const c of SR_USED) c._uslug = usedSlug(c);
const carName = c => `${c.brand} ${c.model} ${c.year}${c.trim ? ' ' + c.trim : ''}`;
const carNameAr = c => (SR_AR_NAMES[c.id] && SR_AR_NAMES[c.id].n) || SR_AR[c.id] || carName(c);
const colorNameAr = (c, n) => (SR_AR_NAMES[c.id] && SR_AR_NAMES[c.id].c && SR_AR_NAMES[c.id].c[n]) || n;
/* revision 20: brand-page cards load the 800px /md/ variant of local stock
   photos; detail galleries keep the full <=200 KB files. */
const cardImg = u => String(u).indexOf('/stock/') === 0 ? String(u).replace(/\/(\d+\.jpg)$/, '/md/$1') : u;
const specAr = (k, v) => (SR_SPEC_AR[k] && SR_SPEC_AR[k][v]) || v;
const isRequest = c => c.stock === 'request';
const usesCommons = c => (c.imgs || []).some(u => String(u).indexOf('wikimedia') >= 0);
const brochureUrl = c => (c.brochures && c.brochures[0] && c.brochures[0].url) || (c.brochure && c.brochure.url) || '';

function specRows(c) {
  const s = c.specs || {};
  const rows = [];
  const add = (k, v) => { if (v) rows.push([k, v]); };
  add('Year', c.year); add('Engine', s.Engine); add('Power', s.Power);
  add('Transmission', s.Transmission || s.Gearbox); add('Drivetrain', s.Drivetrain || s.Drive);
  add('Fuel', s.Fuel); add('Mileage', s.Mileage); add('Seats', s.Seats);
  add('Wheels', s.Wheels); add('Fuel economy', s['Fuel economy']);
  add('Body', c.body); add('Condition', c.cond);
  return rows;
}
const AR_LABELS = { 'Year': 'السنة', 'Engine': 'المحرك', 'Power': 'القوة', 'Transmission': 'ناقل الحركة', 'Drivetrain': 'نظام الدفع', 'Fuel': 'الوقود', 'Mileage': 'الممشى', 'Seats': 'المقاعد', 'Wheels': 'العجلات', 'Fuel economy': 'استهلاك الوقود', 'Body': 'الهيكل', 'Condition': 'الحالة' };
function specRowsAr(c) {
  return specRows(c).map(([k, v]) => [AR_LABELS[k] || k, specAr(k, v)]);
}

const CSS = `body{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:0;color:#12212e;background:#f7f5ef}header{background:#0a2540;color:#fff;padding:14px 18px;display:flex;justify-content:space-between;align-items:center}header a{color:#e9c767;text-decoration:none;font-weight:700}.wrap{max-width:960px;margin:0 auto;padding:20px 16px 44px}h1{font-size:28px;margin:10px 0 4px}.price{color:#8a6d1f;font-weight:800;font-size:20px}.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;margin:16px 0}.gal img{width:100%;height:200px;object-fit:cover;border-radius:12px}table{border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden}td{border-top:1px solid #eee;padding:9px 14px}td:first-child{font-weight:700;color:#0a2540}.btn{display:inline-block;background:#0a2540;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700;margin:6px 6px 0 0}.btn.wa{background:#1faa55}.btn.shareB{background:#fff;color:#0a2540;border:2px solid #0a2540;cursor:pointer;font-size:15px}.cols{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.cols span{border:1px solid #ddd;background:#fff;border-radius:999px;padding:6px 12px;font-size:14px}.card{background:#fff;border:1px solid #eee;border-radius:14px;padding:12px;margin:10px 0}.card a{color:#0a2540;font-weight:700;text-decoration:none}.note{color:#667;font-size:13px}footer{background:#0a2540;color:#cdd8e4;padding:22px 18px;text-align:center}
.thmBtn{width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.45);background:transparent;color:#e9c767;display:grid;place-items:center;cursor:pointer;flex:0 0 auto;padding:0}
.thmBtn svg{display:block}
.thmBtn .icSun{display:none}
html[data-theme="dark"] .thmBtn .icMoon{display:none}
html[data-theme="dark"] .thmBtn .icSun{display:block}
html[data-theme="dark"] body{background:#101114;color:#e8edf3}
html[data-theme="dark"] table{background:#17181d}
html[data-theme="dark"] td{border-top-color:#26282f}
html[data-theme="dark"] td:first-child{color:#e7c65a}
html[data-theme="dark"] .card{background:#17181d;border-color:#26282f}
html[data-theme="dark"] .card a{color:#8fc1f0}
html[data-theme="dark"] .cols span{background:#17181d;border-color:#33363f;color:#e8edf3}
html[data-theme="dark"] .note{color:#9aa7b5}
html[data-theme="dark"] .price{color:#e7c65a}
html[data-theme="dark"] .btn.shareB{background:#17181d;color:#8fc1f0;border-color:#8fc1f0}
html[data-theme="dark"] #shMenu{background:#17181d;border-color:#33363f}`;

const SHARE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
function shareBlock(url, title, ar) {
  const t = encodeURIComponent(title), u = encodeURIComponent(url);
  const L = ar
    ? { share: 'مشاركة', wa: 'واتساب', tg: 'تيليجرام', x: 'إكس', fb: 'فيسبوك', cp: 'نسخ الرابط', copied: 'تم نسخ الرابط ✓' }
    : { share: 'Share', wa: 'WhatsApp', tg: 'Telegram', x: 'X', fb: 'Facebook', cp: 'Copy link', copied: 'Link copied ✓' };
  return `<p><button class="btn shareB" type="button" onclick="mcSharePage()">${SHARE_SVG} ${L.share}</button></p>
<div id="shMenu" hidden style="background:#fff;border:1px solid #e3e7ec;border-radius:14px;padding:10px;max-width:420px;box-shadow:0 18px 40px -18px rgba(10,37,64,.35)">
 <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${t}%20${u}">${L.wa}</a>
 <a class="btn" target="_blank" rel="noopener" href="https://t.me/share/url?url=${u}&text=${t}">${L.tg}</a>
 <a class="btn" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=${t}&url=${u}">${L.x}</a>
 <a class="btn" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${u}">${L.fb}</a>
 <button class="btn" type="button" onclick="mcCopyLink(this)">${L.cp}</button>
</div>
<script>
function mcSharePage(){var url=${JSON.stringify(url)},title=${JSON.stringify(title)};
 if(navigator.share&&window.matchMedia&&matchMedia('(pointer:coarse)').matches){navigator.share({title:title,text:title,url:url}).catch(function(){});return}
 var m=document.getElementById('shMenu');m.hidden=!m.hidden}
function mcCopyLink(b){var url=${JSON.stringify(url)};
 function done(){var o=b.textContent;b.textContent=${JSON.stringify(L.copied)};setTimeout(function(){b.textContent=o},1800)}
 if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(done).catch(function(){mcCopyFallback(url);done()})}else{mcCopyFallback(url);done()}}
function mcCopyFallback(t){var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}ta.remove()}
</script>`;
}

function hreflangPair(enUrl, arUrl) {
  return `<link rel="alternate" hreflang="en" href="${enUrl}">
<link rel="alternate" hreflang="ar" href="${arUrl}">
<link rel="alternate" hreflang="x-default" href="${enUrl}">`;
}

/* Revision 27: two pairs of cars share a display name (Corolla 2.0L XLI,
   Land Cruiser GX-R 4.0L V6) — later duplicates get their first colour
   appended to the <title> so every page title is unique. */
const nameCount = { en: {}, ar: {} }, nameSeen = { en: {}, ar: {} };
cars.forEach(c => { const e = carName(c), a = carNameAr(c); nameCount.en[e] = (nameCount.en[e] || 0) + 1; nameCount.ar[a] = (nameCount.ar[a] || 0) + 1; });

function carPage(c, ar) {
  const slug = c._slug;
  const enUrl = `${SITE}/cars/${slug}/`, arUrl = `${SITE}/ar/cars/${slug}/`;
  const url = ar ? arUrl : enUrl;
  const name = ar ? carNameAr(c) : carName(c);
  let titleName = name;
  { const lang = ar ? 'ar' : 'en';
    if (nameCount[lang][name] > 1) {
      if (nameSeen[lang][name] && c.colors && c.colors[0]) titleName = name + ' — ' + (ar ? colorNameAr(c, c.colors[0][0]) : c.colors[0][0]);
      nameSeen[lang][name] = 1;
    } }
  const rows = (ar ? specRowsAr(c) : specRows(c)).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  const gal = (c.imgs || []).map(u => `<img src="${esc(u)}" alt="${esc(name)}" loading="lazy">`).join('');
  const cols = (c.colors || []).map(([n]) => `<span>${esc(ar ? colorNameAr(c, n) : n)}</span>`).join('');
  const bUrl = brochureUrl(c);
  let desc = ar
    ? `${name} — اتصل لمعرفة السعر لدى ماجستيك للسيارات، عراد، البحرين. اتصل 17466663 أو واتساب.`
    : `${name} — Call for Price at Majestic Cars, Bahrain. Call 17466663 or WhatsApp. Financing available, subject to bank approval.`;
  if (!ar && desc.length > 165) // very long trim names: drop the trim from the description only
    desc = `${c.brand} ${c.model} ${c.year} — Call for Price at Majestic Cars, Bahrain. Call 17466663 or WhatsApp. Financing available, subject to bank approval.`;
  const waText = encodeURIComponent(ar ? `مرحباً، أستفسر عن ${name}` : `Hi, I am asking about the ${name}`);
  const shareTitle = ar
    ? `${name} — اتصل لمعرفة السعر لدى ماجستيك للسيارات`
    : `${name} — Call for Price at Majestic Cars, Arad`;
  const attrib = isRequest(c) && usesCommons(c)
    ? (ar
      ? `<p class="note">الصور عبر ويكيميديا كومنز — منشورة برخص المشاع الإبداعي من مساهميها.</p>`
      : `<p class="note">Photos via Wikimedia Commons — shared under CC licences by their contributors.</p>`)
    : '';
  const T = ar
    ? { back: 'عودة إلى المعرض', price: 'اتصل لمعرفة السعر', call: 'اتصل 17466663', wa: 'واتساب', brochure: 'الكتيب الرسمي (PDF)', colours: 'الألوان', specs: 'المواصفات', more: 'المزيد من', foot: 'ماجستيك للسيارات — عراد، البحرين. جميع الأسعار عند الاتصال.' }
    : { back: 'Back to the showroom', price: 'Call for Price', call: 'Call 17466663', wa: 'WhatsApp', brochure: 'Official brochure (PDF)', colours: 'Colours', specs: 'Specifications', more: 'More from', foot: 'Majestic Cars — Arad, Bahrain. All cars are Call for Price.' };
  const ld = { '@context': 'https://schema.org', '@type': 'Car', name, brand: c.brand, model: c.model, vehicleModelDate: c.year, url, offers: { '@type': 'Offer', availability: 'https://schema.org/InStock', priceSpecification: { '@type': 'PriceSpecification', description: T.price } }, seller: { '@type': 'AutoDealer', name: 'Majestic Cars', telephone: '+97317466663', address: 'Arad, Bahrain' } };
  return `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}"${ar ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titleName)} — ${ar ? 'ماجستيك للسيارات' : 'Majestic Cars'}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
${hreflangPair(enUrl, arUrl)}
<link rel="manifest" href="/manifest.json">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})</script>
<meta name="theme-color" content="#0a2540">
<script>/* revision 33: dark mode — resolve the theme before first paint.
   A stored choice (localStorage majestic_theme) wins; otherwise follow the
   device via prefers-color-scheme. majThemeToggle() flips and remembers. */
(function(){var t='light';try{var s=localStorage.getItem('majestic_theme');if(s==='dark'||s==='light')t=s;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)t='dark'}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540')})();
function majThemeSync(){var b=document.getElementById('themeBtn');if(!b)return;var d=document.documentElement.dataset.theme==='dark',a=document.documentElement.lang==='ar';
b.setAttribute('aria-label',d?(a?'التبديل إلى الوضع الفاتح':'Switch to light mode'):(a?'التبديل إلى الوضع الداكن':'Switch to dark mode'));
b.title=d?(a?'الوضع الفاتح':'Light mode'):(a?'الوضع الداكن':'Dark mode')}
function majThemeToggle(){var t=document.documentElement.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem('majestic_theme',t)}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540');majThemeSync()}
document.addEventListener('DOMContentLoaded',majThemeSync);
</script>
<meta property="og:title" content="${esc(name)} — ${ar ? 'ماجستيك للسيارات' : 'Majestic Cars'}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="product">
<meta property="og:url" content="${url}">
${c.imgs && c.imgs[0] ? `<meta property="og:image" content="${esc(c.imgs[0])}">` : ''}
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<header><a href="${SITE}/">Majestic Cars | الفخامة للسيارات</a><a href="${SITE}/">${T.back}</a><button class="thmBtn" id="themeBtn" type="button" onclick="majThemeToggle()" aria-label="Switch to dark mode"><svg class="icMoon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg class="icSun" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button></header>
<div class="wrap">
<h1>${esc(name)}</h1>
<div class="price">${T.price}</div>
<p><a class="btn" href="tel:+97317466663">${T.call}</a> <a class="btn wa" href="https://wa.me/97366991113?text=${waText}">${T.wa}</a>${bUrl ? ` <a class="btn" href="${esc(bUrl)}" target="_blank" rel="noopener">${T.brochure}</a>` : ''}</p>
${shareBlock(url, shareTitle, ar)}
<div class="gal">${gal}</div>
${attrib}
${cols ? `<h2>${T.colours}</h2><div class="cols">${cols}</div>` : ''}
<h2>${T.specs}</h2>
<table>${rows}</table>
<p class="note">${T.more} <a href="${ar ? `${SITE}/ar/brands/${slugify(c.brand)}/` : `${SITE}/brands/${slugify(c.brand)}/`}">${esc(c.brand)}</a></p>
</div>
<footer>${T.foot}</footer>
</body>
</html>`;
}

function brandPage(brand, ar) {
  const slug = slugify(brand);
  const enUrl = `${SITE}/brands/${slug}/`, arUrl = `${SITE}/ar/brands/${slug}/`;
  const url = ar ? arUrl : enUrl;
  const list = cars.filter(c => c.brand === brand);
  const cards = list.map(c => {
    const nm = ar ? carNameAr(c) : carName(c);
    const href = ar ? `${SITE}/ar/cars/${c._slug}/` : `${SITE}/cars/${c._slug}/`;
    return `<div class="card">${c.imgs && c.imgs[0] ? `<img src="${esc(cardImg(c.imgs[0]))}" alt="${esc(nm)}" loading="lazy" style="width:100%;height:170px;object-fit:cover;border-radius:10px">` : ''}<p><a href="${href}">${esc(nm)}</a></p><p class="note">${ar ? 'اتصل لمعرفة السعر' : 'Call for Price'}</p></div>`;
  }).join('');
  const desc = ar
    ? `سيارات ${brand} لدى ماجستيك للسيارات، عراد، البحرين — السعر عند الاتصال لكل سيارة.`
    : `${brand} cars at Majestic Cars, Arad, Bahrain — Call for Price on every car.`;
  return `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}"${ar ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(brand)} — ${ar ? 'ماجستيك للسيارات' : 'Majestic Cars'}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
${hreflangPair(enUrl, arUrl)}
<link rel="manifest" href="/manifest.json">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})</script>
<meta name="theme-color" content="#0a2540">
<script>/* revision 33: dark mode — resolve the theme before first paint.
   A stored choice (localStorage majestic_theme) wins; otherwise follow the
   device via prefers-color-scheme. majThemeToggle() flips and remembers. */
(function(){var t='light';try{var s=localStorage.getItem('majestic_theme');if(s==='dark'||s==='light')t=s;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)t='dark'}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540')})();
function majThemeSync(){var b=document.getElementById('themeBtn');if(!b)return;var d=document.documentElement.dataset.theme==='dark',a=document.documentElement.lang==='ar';
b.setAttribute('aria-label',d?(a?'التبديل إلى الوضع الفاتح':'Switch to light mode'):(a?'التبديل إلى الوضع الداكن':'Switch to dark mode'));
b.title=d?(a?'الوضع الفاتح':'Light mode'):(a?'الوضع الداكن':'Dark mode')}
function majThemeToggle(){var t=document.documentElement.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem('majestic_theme',t)}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540');majThemeSync()}
document.addEventListener('DOMContentLoaded',majThemeSync);
</script>
<style>${CSS}</style>
</head>
<body>
<header><a href="${SITE}/">Majestic Cars | الفخامة للسيارات</a><a href="${SITE}/">${ar ? 'عودة إلى المعرض' : 'Back to the showroom'}</a><button class="thmBtn" id="themeBtn" type="button" onclick="majThemeToggle()" aria-label="Switch to dark mode"><svg class="icMoon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg class="icSun" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button></header>
<div class="wrap">
<h1>${esc(brand)}</h1>
<p class="note">${ar ? `${list.length} سيارة لدى ماجستيك للسيارات — السعر عند الاتصال لكل سيارة.` : `${list.length} cars at Majestic Cars — Call for Price on every car.`}</p>
${cards}
</div>
<footer>${ar ? 'ماجستيك للسيارات — عراد، البحرين. جميع الأسعار عند الاتصال.' : 'Majestic Cars — Arad, Bahrain. All cars are Call for Price.'}</footer>
</body>
</html>`;
}


/* ---------- revision 32: Used Cars static pages ----------
   Real stock only, cash, Call for Price, WhatsApp 66995777 (used cars) —
   never 66991113, and no financing copy anywhere on used pages. The
   header carries the showroom maroon instead of the shared navy. */
function usedCarPage(c, ar) {
  const slug = c._uslug;
  const enUrl = `${SITE}/used/${slug}/`, arUrl = `${SITE}/ar/used/${slug}/`;
  const listUrl = ar ? `${SITE}/ar/used/` : `${SITE}/used/`;
  const url = ar ? arUrl : enUrl;
  const name = ar ? carNameAr(c) : carName(c);
  const titleName = name + (ar ? ' (مستعملة)' : ' (Used)');
  const rows = (ar ? specRowsAr(c) : specRows(c)).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  const gal = (c.imgs || []).map(u => `<img src="${esc(u)}" alt="${esc(name)}" loading="lazy">`).join('');
  const cols = (c.colors || []).map(([n]) => `<span>${esc(ar ? colorNameAr(c, n) : n)}</span>`).join('');
  const desc = ar
    ? `${name} مستعملة للبيع كاش لدى ماجستيك للسيارات، عراد، البحرين — السعر عند الاتصال. اتصل 17466663 أو واتساب 66995777.`
    : `Used ${name} for cash at Majestic Cars, Arad, Bahrain — Call for Price. Call 17466663 or WhatsApp 66995777.`;
  const waText = encodeURIComponent(ar ? `مرحباً، أستفسر عن السيارة المستعملة ${name}` : `Hi, I am asking about the used ${name}`);
  const shareTitle = ar
    ? `${name} مستعملة — اتصل لمعرفة السعر لدى ماجستيك للسيارات`
    : `Used ${name} — Call for Price at Majestic Cars, Arad`;
  const T = ar
    ? { back: 'عودة إلى السيارات المستعملة', price: 'اتصل لمعرفة السعر', call: 'اتصل 17466663', wa: 'واتساب المستعمل', colours: 'الألوان', specs: 'المواصفات', more: 'كل السيارات المستعملة:', cash: 'البيع كاش — السيارات المستعملة بدون تمويل، وكل سيارة مفحوصة قبل العرض.', foot: 'ماجستيك للسيارات — عراد، البحرين. جميع الأسعار عند الاتصال.' }
    : { back: 'Back to used cars', price: 'Call for Price', call: 'Call 17466663', wa: 'WhatsApp — Used cars', colours: 'Colours', specs: 'Specifications', more: 'All used cars:', cash: 'Cash sale — used cars are not financed, and every used car is inspected before it is listed.', foot: 'Majestic Cars — Arad, Bahrain. All cars are Call for Price.' };
  const ld = { '@context': 'https://schema.org', '@type': 'Car', name, brand: c.brand, model: c.model, vehicleModelDate: c.year, itemCondition: 'https://schema.org/UsedCondition', url, offers: { '@type': 'Offer', availability: 'https://schema.org/InStock', priceSpecification: { '@type': 'PriceSpecification', description: T.price } }, seller: { '@type': 'AutoDealer', name: 'Majestic Cars', telephone: '+97317466663', address: 'Arad, Bahrain' } };
  return `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}"${ar ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titleName)} — ${ar ? 'ماجستيك للسيارات' : 'Majestic Cars'}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
${hreflangPair(enUrl, arUrl)}
<link rel="manifest" href="/manifest.json">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})</script>
<meta name="theme-color" content="#0a2540">
<script>/* revision 33: dark mode — resolve the theme before first paint.
   A stored choice (localStorage majestic_theme) wins; otherwise follow the
   device via prefers-color-scheme. majThemeToggle() flips and remembers. */
(function(){var t='light';try{var s=localStorage.getItem('majestic_theme');if(s==='dark'||s==='light')t=s;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)t='dark'}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540')})();
function majThemeSync(){var b=document.getElementById('themeBtn');if(!b)return;var d=document.documentElement.dataset.theme==='dark',a=document.documentElement.lang==='ar';
b.setAttribute('aria-label',d?(a?'التبديل إلى الوضع الفاتح':'Switch to light mode'):(a?'التبديل إلى الوضع الداكن':'Switch to dark mode'));
b.title=d?(a?'الوضع الفاتح':'Light mode'):(a?'الوضع الداكن':'Dark mode')}
function majThemeToggle(){var t=document.documentElement.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem('majestic_theme',t)}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540');majThemeSync()}
document.addEventListener('DOMContentLoaded',majThemeSync);
</script>
<meta property="og:title" content="${esc(name)} — ${ar ? 'ماجستيك للسيارات' : 'Majestic Cars'}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="product">
<meta property="og:url" content="${url}">
${c.imgs && c.imgs[0] ? `<meta property="og:image" content="${esc(c.imgs[0])}">` : ''}
<style>${CSS}header{background:#4a0d16}header a{color:#f3d27a}</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<header><a href="${SITE}/">Majestic Cars | الفخامة للسيارات</a><a href="${listUrl}">${T.back}</a><button class="thmBtn" id="themeBtn" type="button" onclick="majThemeToggle()" aria-label="Switch to dark mode"><svg class="icMoon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg class="icSun" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button></header>
<div class="wrap">
<h1>${esc(name)}</h1>
<div class="price">${T.price}</div>
<p class="note">${T.cash}</p>
<p><a class="btn" href="tel:+97317466663">${T.call}</a> <a class="btn wa" href="https://wa.me/97366995777?text=${waText}">${T.wa}</a></p>
${shareBlock(url, shareTitle, ar)}
<div class="gal">${gal}</div>
${cols ? `<h2>${T.colours}</h2><div class="cols">${cols}</div>` : ''}
<h2>${T.specs}</h2>
<table>${rows}</table>
<p class="note">${T.more} <a href="${listUrl}">${ar ? 'السيارات المستعملة' : 'Used cars'}</a></p>
</div>
<footer>${T.foot}</footer>
</body>
</html>`;
}

function usedListPage(ar) {
  const enUrl = `${SITE}/used/`, arUrl = `${SITE}/ar/used/`;
  const url = ar ? arUrl : enUrl;
  const cards = SR_USED.map(c => {
    const nm = ar ? carNameAr(c) : carName(c);
    const href = ar ? `${SITE}/ar/used/${c._uslug}/` : `${SITE}/used/${c._uslug}/`;
    const meta = [c.year, c.specs && c.specs.Mileage, c.specs && c.specs.Transmission].filter(Boolean).join(' · ');
    return `<div class="card">${c.imgs && c.imgs[0] ? `<img src="${esc(cardImg(c.imgs[0]))}" alt="${esc(nm)}" loading="lazy" style="width:100%;height:170px;object-fit:cover;border-radius:10px">` : ''}<p><a href="${href}">${esc(nm)}</a></p>${meta ? `<p class="note">${esc(meta)}</p>` : ''}<p class="note">${ar ? 'اتصل لمعرفة السعر · كاش' : 'Call for Price · Cash'}</p></div>`;
  }).join('');
  const empty = ar
    ? `<div class="card"><p><b>لا سيارات مستعملة معروضة حالياً</b></p><p class="note">مخزون المستعمل يتغير بسرعة وأفضل السيارات غالباً تنباع قبل ما تنعرض. راسلنا واتساب 66995777 وقل لنا شنو تدور — أو اتصل بالمعرض 17466663.</p><p><a class="btn wa" href="https://wa.me/97366995777">واتساب 66995777</a> <a class="btn" href="tel:+97317466663">اتصل 17466663</a></p></div>`
    : `<div class="card"><p><b>No used cars listed right now</b></p><p class="note">Used stock changes fast and the best cars often sell before they are listed. WhatsApp our used-cars team on 66995777 and tell us what you are looking for — or call the showroom on 17466663.</p><p><a class="btn wa" href="https://wa.me/97366995777">WhatsApp 66995777</a> <a class="btn" href="tel:+97317466663">Call 17466663</a></p></div>`;
  const desc = ar
    ? 'سيارات مستعملة مفحوصة للبيع كاش لدى ماجستيك للسيارات، عراد، البحرين — السعر عند الاتصال. واتساب المستعمل 66995777.'
    : 'Inspected used cars for cash at Majestic Cars, Arad, Bahrain — Call for Price on every car. Used cars WhatsApp 66995777.';
  const intro = ar
    ? 'سيارات مستعملة مفحوصة، والبيع كاش — لا تمويل على المستعمل. المخزون يتغير بسرعة، فإذا شفت سيارة تناسبك كلمنا فوراً.'
    : 'Inspected used cars, sold for cash — no financing on used cars. Stock changes fast, so if a car fits you, message us straight away.';
  return `<!DOCTYPE html>
<html lang="${ar ? 'ar' : 'en'}"${ar ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${ar ? 'سيارات مستعملة — ماجستيك للسيارات' : 'Used Cars — Majestic Cars'}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
${hreflangPair(enUrl, arUrl)}
<link rel="manifest" href="/manifest.json">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})</script>
<meta name="theme-color" content="#0a2540">
<script>/* revision 33: dark mode — resolve the theme before first paint.
   A stored choice (localStorage majestic_theme) wins; otherwise follow the
   device via prefers-color-scheme. majThemeToggle() flips and remembers. */
(function(){var t='light';try{var s=localStorage.getItem('majestic_theme');if(s==='dark'||s==='light')t=s;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)t='dark'}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540')})();
function majThemeSync(){var b=document.getElementById('themeBtn');if(!b)return;var d=document.documentElement.dataset.theme==='dark',a=document.documentElement.lang==='ar';
b.setAttribute('aria-label',d?(a?'التبديل إلى الوضع الفاتح':'Switch to light mode'):(a?'التبديل إلى الوضع الداكن':'Switch to dark mode'));
b.title=d?(a?'الوضع الفاتح':'Light mode'):(a?'الوضع الداكن':'Dark mode')}
function majThemeToggle(){var t=document.documentElement.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem('majestic_theme',t)}catch(e){}
document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='dark'?'#0b0c0f':'#0a2540');majThemeSync()}
document.addEventListener('DOMContentLoaded',majThemeSync);
</script>
<style>${CSS}header{background:#4a0d16}header a{color:#f3d27a}</style>
</head>
<body>
<header><a href="${SITE}/">Majestic Cars | الفخامة للسيارات</a><a href="${SITE}/">${ar ? 'عودة إلى المعرض' : 'Back to the showroom'}</a><button class="thmBtn" id="themeBtn" type="button" onclick="majThemeToggle()" aria-label="Switch to dark mode"><svg class="icMoon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg class="icSun" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button></header>
<div class="wrap">
<h1>${ar ? 'سيارات مستعملة' : 'Used Cars'}</h1>
<p class="note">${intro}</p>
${SR_USED.length ? cards : empty}
</div>
<footer>${ar ? 'ماجستيك للسيارات — عراد، البحرين. جميع الأسعار عند الاتصال.' : 'Majestic Cars — Arad, Bahrain. All cars are Call for Price.'}</footer>
</body>
</html>`;
}

let carCount = 0, brandCount = 0;
const urls = [`${SITE}/`, `${SITE}/privacy/`, `${SITE}/terms/`];
for (const c of cars) {
  const slug = c._slug;
  for (const ar of [false, true]) {
    const dir = path.join(ROOT, ...(ar ? ['ar', 'cars', slug] : ['cars', slug]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), carPage(c, ar));
  }
  urls.push(`${SITE}/cars/${slug}/`, `${SITE}/ar/cars/${slug}/`);
  carCount++;
}
for (const b of brands) {
  const slug = slugify(b);
  for (const ar of [false, true]) {
    const dir = path.join(ROOT, ...(ar ? ['ar', 'brands', slug] : ['brands', slug]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), brandPage(b, ar));
  }
  urls.push(`${SITE}/brands/${slug}/`, `${SITE}/ar/brands/${slug}/`);
  brandCount++;
}
/* revision 32: used listing (always, even when empty) + used details */
let usedCount = 0;
for (const ar of [false, true]) {
  const dir = path.join(ROOT, ...(ar ? ['ar', 'used'] : ['used']));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), usedListPage(ar));
}
urls.push(`${SITE}/used/`, `${SITE}/ar/used/`);
for (const c of SR_USED) {
  for (const ar of [false, true]) {
    const dir = path.join(ROOT, ...(ar ? ['ar', 'used', c._uslug] : ['used', c._uslug]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), usedCarPage(c, ar));
  }
  urls.push(`${SITE}/used/${c._uslug}/`, `${SITE}/ar/used/${c._uslug}/`);
  usedCount++;
}
const today = new Date().toISOString().slice(0, 10);
const sm = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`;
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sm);
console.log(`gen-pages: ${carCount} cars x2 (EN+AR), ${brandCount} brands x2, ${usedCount} used cars x2 + used listings, sitemap ${urls.length} urls`);
