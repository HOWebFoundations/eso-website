// Screen by screen: nothing overlaps, nothing is cut off, every control does something.
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { browser, build, checks, site, storage } from './harness.mjs';

const dist = join(mkdtempSync(join(tmpdir(), 'eso-layout-')), 'dist');
const store = await storage(); await build(dist, store);
const web = await site(dist, store), br = await browser();
const { ok, done } = checks('layout');
const visit = async (path, w = 1280, h = 900, opts = {}) => { const p = await br.page({ viewport: { width: w, height: h }, ...opts }); await p.goto(web.url + path); await p.waitForLoadState('networkidle'); return p; };
const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// hero at every width, both reading directions
await Promise.all([390, 820, 1024, 1100, 1280, 1440].flatMap(w => ['/', '/ar', '/fr'].map(async (path) => {
  const p = await visit(path, w, w < 600 ? 844 : 900);
  const r = await p.evaluate(() => {
    const box = (s) => [...document.querySelectorAll(s)].map(e => e.getBoundingClientRect());
    const panels = box('.advisory-glass-panel'), hero = box('.advisory-hero')[0], cap = box('.hero-caption')[0];
    return { hit: box('.hero-quote, .hero-controls').some(c => panels.some(b => c.right > b.left && c.left < b.right && c.bottom > b.top && c.top < b.bottom)), cut: cap.bottom > hero.bottom + 1 };
  });
  ok(!r.hit, `${path} ${w}px: quote clear of the panels`); ok(!r.cut, `${path} ${w}px: quote inside the hero`); ok(await wide(p) <= 0, `${path} ${w}px: no sideways scrolling`);
  await p.context().close();
})));

// three photos, three quotes, moving together
{ const p = await visit('/'); const at = () => p.evaluate(() => ['.hero-slide', '.hero-quote', '.hero-dot'].map(s => [...document.querySelectorAll(s)].findIndex(e => e.classList.contains('is-active'))).join());
  ok(await at() === '0,0,0', 'slideshow starts on the first photo'); await p.click('.hero-arrow.next'); ok(await at() === '1,1,1', 'next arrow'); await p.click('.hero-arrow.prev'); await p.click('.hero-arrow.prev'); ok(await at() === '2,2,2', 'previous arrow wraps round'); await p.click('.hero-dot[data-i="1"]'); ok(await at() === '1,1,1', 'dots');
  await p.hover('.nav-links .nav-dropbtn'); ok(await p.locator('.nav-links .dropdown-content').isVisible(), 'menu opens under the mouse'); await p.mouse.move(5, 700); await p.focus('.nav-links .nav-dropbtn'); ok(await p.locator('.nav-links .dropdown-content').isVisible(), 'and from the keyboard');
  await p.click('.lang-btn[data-lang="fr"]'); await p.waitForURL(/\/fr$/); ok(true, 'language buttons'); await p.context().close(); }
{ const p = await visit('/', 390, 844, { isMobile: true, hasTouch: true }); await p.tap('#hamburger'); await p.waitForTimeout(500); await p.tap('.nav-links .nav-dropbtn'); ok(await p.locator('.nav-links .dropdown-content').isVisible(), 'phone menu and its sub-menu open'); await p.tap('.nav-links a[href="/careers"]'); await p.waitForURL(/careers/); ok(true, 'and lead somewhere'); await p.context().close(); }

// careers: four roles on one line, buttons fill in the form
await Promise.all([390, 768, 1024, 1280].map(async (w) => { const p = await visit('/careers', w); const rows = await p.evaluate(() => new Set([...document.querySelectorAll('.careers-roles .service-card')].map(c => Math.round(c.getBoundingClientRect().top))).size); ok(rows === (w < 768 ? 4 : 1), `careers ${w}px: ${rows} row(s)`); ok(await wide(p) <= 0, `careers ${w}px: no sideways scrolling`); await p.context().close(); }));
{ const p = await visit('/careers'); for (const role of ['junior-auditor', 'accountant']) { await p.click(`.apply-btn[data-role="${role}"]`); ok(await p.inputValue('#position') === role, `Apply chooses ${role}`); } ok(/careers\?sent=1$/.test(await p.inputValue('form.contact-form-submit [name="_next"]')), 'applicants return to the site'); await p.goto(web.url + '/ar/careers?sent=1'); ok(await p.locator('.careers-status').isVisible(), 'and are thanked'); await p.context().close(); }

// contact form: delivered through the visitor's browser, answers in the page's language
for (const [path, sent, reply] of [['/contact', true, /has been sent/], ['/fr/contact', true, /bien été envoyé/], ['/ar/contact', false, /info@eso-acc\.com/]]) {
  const p = await visit(path); let relayed = null; await p.context().route('https://formsubmit.co/**', r => { relayed = r.request(); return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ success: String(sent) }) }); });
  await p.click('.js-contact-form [type=submit]'); ok(await p.locator('.form-status').isVisible() && !relayed, `${path}: an empty form is not sent`);
  for (const [n, v] of [['Name', 'A'], ['Email', 'a@b.co'], ['Subject', 'S'], ['Message', 'M']]) await p.fill(`.js-contact-form [name="${n}"]`, v);
  await p.click('.js-contact-form [type=submit]'); await p.waitForFunction(() => !document.querySelector('.js-contact-form [type=submit]').disabled); const msg = await p.textContent('.form-status');
  ok(relayed && relayed.url().endsWith('info%40eso-acc.com') && reply.test(msg), `${path}: "${msg.trim()}"`); await p.context().close();
}

// every page of the site, in every language, fits a small phone, a phone and a computer
{ const paths = [...readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(/<loc>https:\/\/eso-acc\.com([^<]*)/g)].map(m => m[1] || '/'); const queue = paths.slice(); const wideAt = [];
  await Promise.all(Array.from({ length: 6 }, async () => { const p = await br.page(); for (let path; (path = queue.shift());) { await p.goto(web.url + path, { waitUntil: 'load' }); for (const w of [360, 390, 1280]) { await p.setViewportSize({ width: w, height: 844 }); const x = await wide(p); if (x > 0) wideAt.push(`${path} at ${w}px by ${x}px (${await p.evaluate(() => { const W = document.documentElement.clientWidth; const e = [...document.querySelectorAll('body *')].filter(e => { const b = e.getBoundingClientRect(); return b.width && (b.right > W + 1 || b.left < -1) && getComputedStyle(e).position !== 'fixed' && !e.closest('.nav-links, .marquee, [class*="track"]'); }).pop(); return e ? e.tagName + '.' + e.className + ' "' + e.textContent.trim().slice(0, 40) + '"' : '?'; })})`); } } await p.context().close(); }));
  ok(paths.length === 111 && !wideAt.length, `${paths.length} pages fit their screen; too wide: ${wideAt.length} ${wideAt.slice(0, 12).join(' || ')}`); }
{ const p = await visit('/team', 390); const r = await p.$$eval('#staff-grid .team-img', els => els.map(e => { const b = e.getBoundingClientRect(); return b.height / b.width; })); ok(r.length === 7 && r.every(x => x > 1.2), `staff photos are portraits on phones (${r.map(x => x.toFixed(2))})`); await p.context().close(); }

// rules from vercel.json
const head = async (path, host) => fetch(web.url + path, { redirect: 'manual', headers: host ? { 'x-test-host': host } : {} });
ok((await head('/', 'eso-website.vercel.app')).headers.get('x-robots-tag') && !(await head('/')).headers.get('x-robots-tag'), 'staging address hidden from search engines, real domain open');
ok(/noindex/.test((await head('/eso-admin-7fk29c')).headers.get('x-robots-tag')), 'admin always hidden'); ok((await head('/ols/products')).headers.get('location') === '/services', 'old address redirects'); ok((await head('/nope')).status === 404, 'unknown pages answer 404');
ok(!/unsafe-inline/.test((await head('/')).headers.get('content-security-policy').match(/script-src[^;]*/)[0]), 'no inline scripts allowed on public pages');

ok(!br.problems.length, `no script errors or blocked resources: ${[...new Set(br.problems)].slice(0, 4).join(' || ')}`);
done(); await br.close(); web.close(); store.close();
