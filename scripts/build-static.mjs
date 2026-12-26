// ============================================================================
//  Static site generator for ESO.
//  Slices the single-document source (index.html) into per-route, per-language
//  static HTML with baked-in translations AND the CMS content (text, images,
//  team, leadership, contact, theme, hidden studies, decrees) plus articles
//  published in the admin as their own pages.
//
//  CMS content is read from Supabase at build time (SUPABASE_URL /
//  SUPABASE_SECRET_KEY, set on Vercel). If they are set and storage cannot be
//  read, the build fails rather than publishing the site without its content.
//  Without them the build uses scripts/.cms-mock.json, or the built-in defaults.
//
//  Edits saved after a build are applied in the browser by static-site.js. For
//  that, every page carries the revision of the data it was built with, and
//  cms-base.json holds the built-in value of everything the build overrode.
//
//  SEO output per page: localised title/description (meta-routes.json), canonical,
//  hreflang, Open Graph + Twitter, BreadcrumbList and Article structured data,
//  width/height + lazy loading on images, icons/manifest, generated sitemap.xml,
//  a 404 page. The *.vercel.app addresses are kept out of search by a header in
//  vercel.json; pages that must never be indexed carry a robots meta tag.
// ============================================================================
import { parse } from 'node-html-parser';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getContent, getArticles, getDecrees, rev } from '../api/_content.js';
import '../cms-render.js';

const C = globalThis.EsoCms;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = process.env.DIST_DIR || join(ROOT, 'dist');
const DOMAIN = 'https://eso-acc.com';
const LANGS = ['en', 'ar', 'fr'];
const PARSE_OPTS = { comment: true, blockTextElements: { script: true, style: true, noscript: true } };
const esc = C.esc;
const ldjson = (obj) => `\n  <script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
const isoDate = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? String(d).slice(0, 10) : undefined);

// ---- Inputs ----
const html = readFileSync(join(ROOT, 'index.html'), 'utf8').replace(/© 20\d\d /, `© ${new Date().getFullYear()} `);
const SOURCE = parse(html, PARSE_OPTS); // read only, for the built-in values
const meta = JSON.parse(readFileSync(join(ROOT, 'meta-routes.json'), 'utf8'));
const IMG_META = JSON.parse(readFileSync(join(ROOT, 'scripts', 'image-meta.json'), 'utf8'));
const tWin = {};
new Function('window', readFileSync(join(ROOT, 'translations.js'), 'utf8'))(tWin);
const T = tWin.translations;
const scriptSrc = readFileSync(join(ROOT, 'script.js'), 'utf8');
const SLUG = new Function('return ' + scriptSrc.match(/const SLUG = (\{[\s\S]*?\n  \});/)[1])();

const studySlug = (a) => (a ? (a.getAttribute('href') || '').replace(/^.*\/insights\//, '').replace(/[?#].*$/, '') : '');
// Publication dates of the built-in studies, read once from the insights listing cards.
const STUDY_DATES = {};
SOURCE.querySelectorAll('#insights-grid .insight-card').forEach((card) => {
  const slug = studySlug(card.querySelector('a.read-more')); const dt = new Date(card.querySelector('.date').text.trim() + ' UTC');
  if (slug && !isNaN(dt)) STUDY_DATES[slug] = dt.toISOString().slice(0, 10);
});

// ---- Load CMS content ----
let CMS = {}, ARTICLES = [], DECREES = [];
const mockPath = join(ROOT, 'scripts', '.cms-mock.json');
if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
  [CMS, ARTICLES, DECREES] = await Promise.all([getContent(), getArticles(), getDecrees()]);
  console.log(`[build] CMS: ${Object.keys(CMS).join(', ') || 'no overrides'}; ${ARTICLES.length} article(s), ${DECREES.length} decree(s)`);
} else if (existsSync(mockPath)) {
  const mock = JSON.parse(readFileSync(mockPath, 'utf8'));
  CMS = mock.content || {}; ARTICLES = mock.articles || []; DECREES = mock.decrees || [];
  console.log('[build] using local CMS mock');
} else {
  console.log('[build] no Supabase creds, building on defaults (no CMS overrides)');
}
const REVS = { content: rev(CMS), articles: rev(ARTICLES), decrees: rev(DECREES) };

// ---- Fold CMS text and pictures over the defaults, remembering each default ----
const BASE = { text: { en: {}, fr: {}, ar: {} }, images: {}, leadership: {}, contact: {} };
const sourceText = (sel) => { const el = SOURCE.querySelector(sel); return el ? el.text.trim() : ''; };
const setText = (l, k, v) => {
  if (v == null || v === '') return;
  if (!(k in BASE.text[l])) BASE.text[l][k] = T[l][k] || '';
  T[l][k] = v;
};
const LEAD = CMS.leadership || {};
const IMAGES = Object.assign({}, CMS.images, LEAD.photo ? { ceo_portrait: LEAD.photo } : null);
for (const l of LANGS) {
  for (const [k, v] of Object.entries((CMS.text && CMS.text[l]) || {})) setText(l, k, v);
  setText(l, 'role_founder', LEAD.role && LEAD.role[l]);
  setText(l, 'desc_founder', LEAD.bio && LEAD.bio[l]);
}
for (const key of Object.keys(IMAGES)) {
  const el = SOURCE.querySelector(`[data-img-key="${key}"]`);
  if (el) BASE.images[key] = el.getAttribute('src') || ((el.getAttribute('style') || '').match(/url\(['"]?([^'")]+)/) || [])[1] || '';
}
if (LEAD.name) BASE.leadership.name = sourceText('#lead-name');
if (CMS.contact) BASE.contact = { address: sourceText('#contact-address'), poBox: sourceText('#contact-pobox'), email: sourceText('#contact-email'), phones: SOURCE.querySelectorAll('#contact-phones a').map((a) => a.text.trim()) };
if (Array.isArray(CMS.team) && CMS.team.length) BASE.team = SOURCE.querySelector('#staff-grid').innerHTML;
const HIDDEN = (CMS.studies && Array.isArray(CMS.studies.hidden)) ? CMS.studies.hidden : [];

// ---- Routing ----
const PATH_TO_ID = {};
for (const id of Object.keys(SLUG)) PATH_TO_ID['/' + SLUG[id]] = id;
PATH_TO_ID['/'] = 'home';
const ROUTES = Object.keys(meta.routes).filter((p) => PATH_TO_ID[p]);
const isHidden = (path) => HIDDEN.includes(path.replace('/insights/', ''));

const langUrl = (lang, path) => { const pre = lang === 'en' ? '' : '/' + lang; return path === '/' ? DOMAIN + (pre || '/') : DOMAIN + pre + path; };
const outFile = (lang, path) => { const pre = lang === 'en' ? '' : '/' + lang; return join(DIST, pre + (path === '/' ? '' : path), 'index.html'); };
const setHead = (head, sel, attr, val) => { const el = head.querySelector(sel); if (el) el.setAttribute(attr, val); };
// Localised route metadata: meta-routes.json entries may carry `fr` / `ar` blocks; English is the fallback.
const routeMeta = (path, lang) => { const m = meta.routes[path] || {}; const l = (lang !== 'en' && m[lang]) || {}; return { title: l.title || m.title || meta.defaults.siteName, description: l.description || m.description || '', ogImage: m.ogImage || meta.defaults.ogImage, ogType: m.ogType || meta.defaults.ogType || 'website' }; };
const bareTitle = (t) => t.replace(/\s*\|\s*ESO.*$/i, '').trim();
const crumbName = (path, lang) => (path === '/' ? { en: 'Home', fr: 'Accueil', ar: 'الرئيسية' }[lang] : bareTitle(routeMeta(path, lang).title));
const ORG = { '@type': 'Organization', name: 'ESO Auditors & Consultants', url: DOMAIN + '/', logo: { '@type': 'ImageObject', url: DOMAIN + '/images/eso-logo.png' } };

// ---- Shared head + shell setup ----
function prepShell(root, lang, path, { title, description, ogImage, ogType, datePublished, noindex }) {
  const htmlEl = root.querySelector('html');
  htmlEl.setAttribute('lang', lang);
  if (lang === 'ar') htmlEl.setAttribute('dir', 'rtl'); else htmlEl.removeAttribute('dir');
  for (const [name, r] of Object.entries(REVS)) htmlEl.setAttribute(`data-${name}-rev`, r);
  const head = root.querySelector('head');
  const canonical = langUrl(lang, path);
  const titleEl = head.querySelector('title'); if (titleEl) titleEl.set_content(esc(title));
  setHead(head, 'meta[name="description"]', 'content', description);
  setHead(head, 'link[rel="canonical"]', 'href', canonical);
  setHead(head, 'link[rel="alternate"][hreflang="en"]', 'href', langUrl('en', path));
  setHead(head, 'link[rel="alternate"][hreflang="ar"]', 'href', langUrl('ar', path));
  setHead(head, 'link[rel="alternate"][hreflang="fr"]', 'href', langUrl('fr', path));
  setHead(head, 'link[rel="alternate"][hreflang="x-default"]', 'href', langUrl('en', path));
  setHead(head, 'meta[property="og:type"]', 'content', ogType || 'website');
  setHead(head, 'meta[property="og:title"]', 'content', title);
  setHead(head, 'meta[property="og:description"]', 'content', description);
  setHead(head, 'meta[property="og:url"]', 'content', canonical);
  setHead(head, 'meta[property="og:image"]', 'content', ogImage);
  setHead(head, 'meta[name="twitter:title"]', 'content', title);
  setHead(head, 'meta[name="twitter:description"]', 'content', description);
  setHead(head, 'meta[name="twitter:image"]', 'content', ogImage);
  setHead(head, 'meta[property="og:locale"]', 'content', lang === 'ar' ? 'ar_LB' : lang === 'fr' ? 'fr_FR' : 'en_US');
  if (datePublished) head.insertAdjacentHTML('beforeend', `\n  <meta property="article:published_time" content="${datePublished}">`);
  // Icons, manifest, theme colour
  head.querySelector('link[rel="icon"]').insertAdjacentHTML('afterend', `\n  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">\n  <link rel="apple-touch-icon" href="/apple-touch-icon.png">\n  <link rel="manifest" href="/site.webmanifest">\n  <meta name="theme-color" content="#22345e">`);
  if (noindex) {
    head.insertAdjacentHTML('afterbegin', '\n  <meta name="robots" content="noindex, nofollow">');
    for (const sel of ['link[rel="canonical"]', 'link[rel="alternate"]', 'meta[property="og:url"]']) head.querySelectorAll(sel).forEach((el) => el.remove());
  }
  // The firm's structured data follows the contact details saved in the admin
  if (CMS.contact) {
    const ld = head.querySelector('script[type="application/ld+json"]'); const firm = JSON.parse(ld.text);
    if (CMS.contact.email) firm.email = CMS.contact.email;
    if (C.phoneList(CMS.contact.phones).length) firm.telephone = C.phoneList(CMS.contact.phones)[0];
    ld.set_content(JSON.stringify(firm).replace(/</g, '\\u003c'));
  }
  // Theme (colours + font) baked into every page
  const css = C.themeCss(CMS.theme), font = C.themeFontUrl(CMS.theme);
  if (font) head.insertAdjacentHTML('beforeend', `\n  <link rel="stylesheet" href="${esc(font)}">`);
  if (css) head.insertAdjacentHTML('beforeend', `\n  <style id="eso-theme">${css}</style>`);
  const pre = root.querySelector('#eso-preloader'); if (pre) pre.remove();
  // Inline event handlers are not allowed by the Content-Security-Policy; static-site.js binds these itself.
  root.querySelectorAll('[onclick]').forEach((el) => el.removeAttribute('onclick'));
}

function bakeI18n(root, lang) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = T[lang][el.getAttribute('data-i18n')]; if (val == null) return;
    if (el.rawTagName && el.rawTagName.toUpperCase() === 'OPTION') el.set_content(esc(val)); else el.set_content(val);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const val = T[lang][el.getAttribute('data-i18n-placeholder')]; if (val != null) el.setAttribute('placeholder', val);
  });
  // Strings a script needs later: data-i18n-msgs="some_key other_key" becomes data-some-key="…" data-other-key="…"
  root.querySelectorAll('[data-i18n-msgs]').forEach((el) => {
    for (const key of el.getAttribute('data-i18n-msgs').split(' ')) el.setAttribute('data-' + key.replace(/_/g, '-'), T[lang][key]);
  });
}

function applyCMS(root, id, lang) {
  const q = (sel) => root.querySelector(sel);
  for (const [key, url] of Object.entries(IMAGES)) {
    if (!url) continue;
    root.querySelectorAll(`[data-img-key="${key}"]`).forEach((el) => {
      if ((el.rawTagName || '').toLowerCase() !== 'img') { el.setAttribute('style', C.withImage(el.getAttribute('style'), url)); return; }
      el.setAttribute('src', url); el.removeAttribute('width'); el.removeAttribute('height');
    });
  }
  if (BASE.team && q('#staff-grid')) q('#staff-grid').set_content(C.teamHtml(CMS.team));
  if (LEAD.name && q('#lead-name')) q('#lead-name').set_content(esc(LEAD.name));
  if (CMS.contact) {
    const c = CMS.contact;
    const setTxt = (sel, v) => { if (v && String(v).trim() && q(sel)) q(sel).set_content(esc(v)); };
    setTxt('#contact-address', c.address); setTxt('#contact-pobox', c.poBox); setTxt('#contact-email', c.email);
    if (c.email) {
      if (q('#contact-email')) q('#contact-email').setAttribute('href', 'mailto:' + c.email);
      root.querySelectorAll('.contact-form-submit').forEach((f) => f.setAttribute('action', 'https://formsubmit.co/' + c.email));
    }
    if (q('#contact-phones') && C.phoneList(c.phones).length) q('#contact-phones').set_content(C.phonesHtml(c.phones));
  }
  if (q('#decrees-list')) q('#decrees-list').set_content(C.decreesHtml(DECREES, lang, { empty: T[lang].mof_empty, open: T[lang].mof_open_decree, published: T[lang].published_label }));
  // Studies switched off in the admin: not listed anywhere, and their pages are not indexed
  root.querySelectorAll('.insight-card, .news-access-list a[href*="/insights/"]').forEach((el) => {
    if (HIDDEN.includes(studySlug(el.rawTagName === 'a' ? el : el.querySelector('a.read-more')))) el.setAttribute('style', (el.getAttribute('style') || '') + ' display: none;');
  });
  if (q('#insights-grid')) q('#insights-grid').insertAdjacentHTML('afterbegin', C.articleCardsHtml(ARTICLES, lang));
}

// Width/height (no layout shift) and lazy loading for images below the header/hero.
function polishImages(root) {
  root.querySelectorAll('img').forEach((img) => {
    const dims = IMG_META[img.getAttribute('src') || ''];
    if (dims && !img.getAttribute('width') && !img.getAttribute('height')) { img.setAttribute('width', String(dims[0])); img.setAttribute('height', String(dims[1])); }
    if (img.closest('header') || img.closest('.advisory-hero')) return;
    if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
    if (!img.getAttribute('decoding')) img.setAttribute('decoding', 'async');
  });
}

// Structured data: breadcrumbs on every non-home page, Article on study pages.
function addStructuredData(root, lang, path, { title, description, ogImage, datePublished }) {
  const head = root.querySelector('head');
  if (path !== '/') {
    const items = [{ path: '/', name: crumbName('/', lang) }]; let acc = '';
    for (const s of path.split('/').filter(Boolean)) { acc += '/' + s; items.push({ path: acc, name: crumbName(acc, lang) || s }); }
    items[items.length - 1].name = bareTitle(title);
    head.insertAdjacentHTML('beforeend', ldjson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: langUrl(lang, it.path) })) }));
  }
  if (/^\/insights\/.+/.test(path)) {
    const art = { '@context': 'https://schema.org', '@type': 'Article', headline: bareTitle(title), description, image: ogImage, inLanguage: lang, mainEntityOfPage: langUrl(lang, path), author: ORG, publisher: ORG };
    if (datePublished) { art.datePublished = datePublished; art.dateModified = datePublished; }
    head.insertAdjacentHTML('beforeend', ldjson(art));
  }
}

function rewriteLinks(root, lang) {
  if (lang === 'en') return;
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || href[0] !== '/' || href[1] === '/') return;
    if (/^\/(ar|fr)\//.test(href) || href === '/ar' || href === '/fr') return;
    if (/\.[a-z0-9]+($|\?)/i.test(href) || href.startsWith('/api')) return;
    a.setAttribute('href', '/' + lang + (href === '/' ? '' : href));
  });
}
function swapScripts(root) {
  root.querySelectorAll('script[src]').forEach((s) => { if (/\/(translations|script)\.js/.test(s.getAttribute('src'))) s.remove(); });
  root.querySelector('body').insertAdjacentHTML('beforeend', '\n  <script defer src="/cms-render.js"></script>\n  <script defer src="/static-site.js"></script>\n');
}
function keepOnlyView(root, id) {
  root.querySelectorAll('.page-view').forEach((sec) => { if (sec.getAttribute('id') === id) { const cls = sec.getAttribute('class') || ''; if (!/\bactive\b/.test(cls)) sec.setAttribute('class', cls + ' active'); } else sec.remove(); });
}
function finish(root, id, lang) {
  bakeI18n(root, lang);
  applyCMS(root, id, lang);
  polishImages(root);
  rewriteLinks(root, lang);
  swapScripts(root);
  return '<!DOCTYPE html>\n' + root.querySelector('html').toString();
}

// ---- Build a normal route page ----
function buildPage(path, lang) {
  const id = PATH_TO_ID[path];
  const pm = { ...routeMeta(path, lang), datePublished: STUDY_DATES[path.replace('/insights/', '')], noindex: isHidden(path) };
  const root = parse(html, PARSE_OPTS);
  prepShell(root, lang, path, pm);
  if (pm.noindex) root.querySelector('html').removeAttribute('data-content-rev'); // always ask whether it is still hidden
  keepOnlyView(root, id);
  addStructuredData(root, lang, path, pm);
  if (id === 'home') { // first hero photo is the LCP element: fetch it early
    const first = IMAGES.hero_slide_1 || root.querySelector('[data-img-key="hero_slide_1"]').getAttribute('style').match(/url\(['"]?([^'")]+)/)[1];
    root.querySelector('head').insertAdjacentHTML('beforeend', `\n  <link rel="preload" as="image" href="${esc(first)}" fetchpriority="high">`);
  }
  return finish(root, id, lang);
}

// ---- Build the page of an article published in the admin ----
// Without an article: the empty page that vercel.json serves for articles newer than this build.
function buildArticlePage(a, lang) {
  const root = parse(html, PARSE_OPTS);
  const path = a ? '/insights/' + a.slug : '/article-shell';
  const title = a ? C.pick(a.title, lang) : '…';
  const pm = a
    ? { title: title + ' | ESO Insights', description: C.pick(a.desc, lang), ogImage: a.image || meta.defaults.ogImage, ogType: 'article', datePublished: isoDate(a.date) }
    : { title: 'ESO Insights', description: '', ogImage: meta.defaults.ogImage, noindex: true };
  prepShell(root, lang, path, pm);
  keepOnlyView(root, 'article-page');
  if (a) addStructuredData(root, lang, path, pm);
  else { root.querySelector('html').setAttribute('data-article-shell', ''); root.querySelector('html').removeAttribute('data-articles-rev'); }
  const fill = (sel, v) => root.querySelector(sel).set_content(v);
  fill('#article-title', esc(title));
  fill('#article-crumb', esc(title));
  if (a) {
    fill('#article-date', esc(C.fmtDate(a.date, lang)));
    fill('#article-cat', esc(a.category || 'Insights'));
    fill('#article-body', C.articleBodyHtml(a, lang));
    if (a.image) root.querySelector('.study-header').setAttribute('style', C.articleHeaderStyle(a.image));
  }
  return finish(root, 'article-page', lang);
}

// ---- Build the 404 page (English shell, never indexed, no canonical) ----
function build404() {
  const root = parse(html, PARSE_OPTS);
  prepShell(root, 'en', '/404', { title: 'Page not found | ESO Auditors & Consultants', description: 'The page you are looking for does not exist or has moved.', ogImage: meta.defaults.ogImage, noindex: true });
  root.querySelector('.page-view').insertAdjacentHTML('beforebegin',
    `<section id="not-found" class="page-view active"><div class="container" style="min-height: 60vh; display: flex; align-items: center; justify-content: center; text-align: center; padding: 160px 20px 80px;"><div>` +
    `<p class="subtitle" style="color: var(--eso-accent);">404</p><h1 style="font-size: 2rem; margin: 10px 0 14px;">Page not found</h1>` +
    `<p style="color: var(--eso-text-muted); max-width: 520px; margin: 0 auto 26px;">The page you are looking for does not exist or has moved.</p>` +
    `<a href="/" class="btn btn-primary">Back to the homepage</a>` +
    `<p style="margin-top: 22px; font-size: 0.9rem;"><a href="/ar">العربية</a> &nbsp;|&nbsp; <a href="/fr">Français</a> &nbsp;|&nbsp; <a href="/contact">Contact</a></p></div></div></section>`);
  keepOnlyView(root, 'not-found');
  return finish(root, 'not-found', 'en');
}

// ---- Generate ----
if (existsSync(DIST)) rmSync(DIST, { recursive: true, force: true });
let count = 0;
const write = (lang, path, page) => { const out = outFile(lang, path); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, page); count++; };
const sitemap = []; // [path, last modified]
for (const path of ROUTES) {
  if (!isHidden(path)) sitemap.push([path, STUDY_DATES[path.replace('/insights/', '')]]);
  for (const lang of LANGS) write(lang, path, buildPage(path, lang));
}
for (const a of ARTICLES) {
  sitemap.push(['/insights/' + a.slug, isoDate(a.updated) || isoDate(a.date)]);
  for (const lang of LANGS) write(lang, '/insights/' + a.slug, buildArticlePage(a, lang));
}
const pages = count;
for (const lang of LANGS) write(lang, '/article-shell', buildArticlePage(null, lang));
writeFileSync(join(DIST, '404.html'), build404());
writeFileSync(join(DIST, 'cms-base.json'), JSON.stringify(BASE));

// ---- sitemap.xml (every page in every language, with hreflang alternates) ----
{
  const alt = (path) => LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${langUrl(l, path)}"/>`).concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${langUrl('en', path)}"/>`).join('\n');
  const urls = sitemap.flatMap(([path, mod]) => LANGS.map((lang) => `  <url>\n    <loc>${langUrl(lang, path)}</loc>\n${mod ? `    <lastmod>${mod}</lastmod>\n` : ''}${alt(path)}\n  </url>`));
  writeFileSync(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`);
}

// ---- Copy static assets ----
// eso-admin-*.html is the CMS admin (its own app); translations.js is loaded
// by that admin at runtime, so both must ship even though the public pages
// have their text baked in and never load translations.js.
const assets = ['style.css', 'cms-render.js', 'static-site.js', 'favicon.svg', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'site.webmanifest', 'robots.txt', 'llms.txt', 'translations.js'];
for (const f of readdirSync(ROOT)) if (/^eso-admin-.*\.html$/.test(f)) assets.push(f);
for (const asset of assets) cpSync(join(ROOT, asset), join(DIST, asset));
cpSync(join(ROOT, 'images'), join(DIST, 'images'), { recursive: true });

console.log(`Generated ${pages} pages: ${ROUTES.length} routes + ${ARTICLES.length} article(s), x ${LANGS.length} langs; sitemap ${sitemap.length * LANGS.length} URLs; article shell and 404.`);
if (HIDDEN.length) console.log('Hidden built-in studies:', HIDDEN.join(', '));
