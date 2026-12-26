// Reads every built page and fails on anything a visitor or a search engine should never meet.
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'node-html-parser';
import { build, checks, ROOT } from './harness.mjs';

const DOMAIN = 'https://eso-acc.com';
const dist = mkdtempSync(join(tmpdir(), 'eso-pages-'));
await build(dist, null);
const { ok, done } = checks('pages');
const problems = {}; const add = (kind, what) => (problems[kind] = problems[kind] || []).push(what);
const files = []; (function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith('.html') && !n.startsWith('eso-admin')) files.push(p); } })(dist);
const exists = (href) => { const p = join(dist, decodeURIComponent(href.replace(/[?#].*$/, ''))); return [p, join(p, 'index.html'), p + '.html'].some(f => existsSync(f) && statSync(f).isFile()); };
// Links without a destination that static-site.js handles. tests/browser.mjs clicks each kind.
const SCRIPTED = ['nav-dropbtn'];
const seen = { title: new Map(), description: new Map() };

for (const f of files) {
  const src = readFileSync(f, 'utf8'), root = parse(src), head = root.querySelector('head');
  const page = '/' + relative(dist, f).replace(/\/?index\.html$/, '');
  const lang = (page.match(/^\/(ar|fr)(\/|$)/) || [, 'en'])[1];
  const attr = (sel, a) => { const el = head.querySelector(sel); return el ? el.getAttribute(a) || '' : ''; };
  const indexed = !/noindex/.test(attr('meta[name="robots"]', 'content'));
  const text = root.querySelector('body').text;

  // content that must never ship
  for (const re of [/Karar No\./, /lorem ipsum/i, /\bTODO\b/, /example\.com/, /pdf995/, /\u2014/]) if (re.test(text)) add(`forbidden text ${re}`, page);
  if (/images\.unsplash\.com|eso-website\.vercel\.app|javascript:/.test(src)) add('hotlink, staging address or javascript: link', page);

  // controls that lead nowhere
  for (const a of root.querySelectorAll('a')) {
    const h = a.getAttribute('href'), cls = a.getAttribute('class') || '';
    if (!h || h === '#') { if (!SCRIPTED.some(c => cls.includes(c))) add('link without a destination', `${page}: ${a.text.trim().slice(0, 40)}`); }
    else if (h[0] === '#') { if (!root.querySelector(h)) add('link to a missing section', `${page}: ${h}`); }
    else if (h[0] === '/') { if (!exists(h)) add('broken link', `${page} -> ${h}`); if (lang !== 'en' && !h.startsWith('/' + lang) && !/\.\w+$/.test(h)) add('link leaves the language', `${page} -> ${h}`); }
    if (a.getAttribute('target') === '_blank' && !/noopener/.test(a.getAttribute('rel') || '')) add('new tab without noopener', `${page}: ${h}`);
  }
  for (const el of root.querySelectorAll('[style*="url("], img[src]')) { const u = el.getAttribute('src') || (el.getAttribute('style').match(/url\(['"]?([^'")]+)/) || [])[1]; if (u && u[0] === '/' && !exists(u)) add('missing picture', `${page}: ${u}`); }
  for (const img of root.querySelectorAll('img')) if (!(img.getAttribute('alt') || '').trim()) add('picture without alt text', `${page}: ${img.getAttribute('src')}`);

  // what search engines and link previews read
  if (root.querySelectorAll('h1').length !== 1) add('not exactly one h1', page);
  if (root.querySelector('html').getAttribute('lang') !== lang) add('wrong page language', page);
  if ((root.querySelector('html').getAttribute('dir') === 'rtl') !== (lang === 'ar')) add('wrong text direction', page);
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) try { JSON.parse(s.text); } catch { add('invalid structured data', page); }
  if (!indexed) continue;
  const title = head.querySelector('title').text, description = attr('meta[name="description"]', 'content');
  for (const [k, v] of [['title', title], ['description', description]]) { if (seen[k].has(v)) add(`duplicate ${k}`, `${page} = ${seen[k].get(v)}`); seen[k].set(v, page); }
  if (title.length < 15 || title.length > 70) add('title length', `${page} (${title.length})`);
  if (description.length < 60 || description.length > 175) add('description length', `${page} (${description.length})`);
  if (attr('link[rel="canonical"]', 'href') !== DOMAIN + (page === '/' ? '/' : page)) add('wrong canonical', page);
  for (const l of ['en', 'ar', 'fr', 'x-default']) if (!attr(`link[hreflang="${l}"]`, 'href')) add(`no hreflang ${l}`, page);
  for (const [sel, a] of [['meta[property="og:image"]', 'content'], ['meta[name="twitter:image"]', 'content']]) { const u = attr(sel, a); if (!u.startsWith(DOMAIN) || !exists(u.slice(DOMAIN.length))) add('share image missing', `${page}: ${u}`); }
}
for (const [kind, list] of Object.entries(problems)) ok(false, `${kind} (${list.length}): ${list.slice(0, 3).join(' | ')}`);
ok(files.length === 115, `115 pages expected (111 + 3 article shells + 404), got ${files.length}`);

const locs = [...readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)/g)].map(m => m[1]);
ok(locs.length === 111 && locs.every(u => exists(u.slice(DOMAIN.length) || '/')), `sitemap lists 111 existing pages (${locs.length})`);
for (const f of ['robots.txt', 'llms.txt']) { const t = readFileSync(join(dist, f), 'utf8'); ok(!/vercel\.app|eso-admin/.test(t), `${f} names neither the staging address nor the admin`); for (const u of t.match(/https:\/\/eso-acc\.com[^\s)]*/g) || []) ok(exists(u.slice(DOMAIN.length) || '/'), `${f}: ${u} exists`); }
for (const f of ['favicon.ico', 'apple-touch-icon.png', 'site.webmanifest', 'cms-base.json', 'cms-render.js']) ok(existsSync(join(dist, f)), `${f} is published`);

// the same texts exist in all three languages
const win = {}; new Function('window', readFileSync(join(ROOT, 'translations.js'), 'utf8'))(win);
for (const l of ['fr', 'ar']) { const missing = Object.keys(win.translations.en).filter(k => !win.translations[l][k]); ok(!missing.length, `${l} translations complete (missing: ${missing.slice(0, 5)})`); }
done();
