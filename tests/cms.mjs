// Edits the site through the real admin screens and checks the public pages, without a
// rebuild (visitors see it at once) and after one (search engines see it too).
// Usage: node tests/cms.mjs security | content | settings (independent, run side by side)
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { browser, build, checks, site, storage, PASSWORD } from './harness.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'eso-cms-')), dist = join(tmp, 'dist');
const store = await storage();
await build(dist, store);
const web = await site(dist, store), br = await browser();
const part = process.argv[2];
const { ok, done } = checks(`cms ${part}`);
const settle = (p) => p.waitForLoadState('networkidle');
const visit = async (path, opts) => { const p = await br.page(opts); await p.goto(web.url + path); await settle(p); return p; };
const textOf = async (path, sel, opts) => { const p = await visit(path, opts); const t = await p.locator(sel).first().textContent().catch(() => null); await p.context().close(); return t && t.trim(); };
const api = (path, body, ip = '9.9.9.9') => fetch(web.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify(body) });

// ---- log in through the page ----
const admin = await visit('/eso-admin-7fk29c');
admin.on('dialog', d => d.accept());
const tab = (name) => admin.click(`.admin-tab[data-tab="${name}"]`);
const saved = async (sel) => { await admin.locator(`${sel}.ok`).waitFor({ timeout: 8000 }); };
await admin.fill('#pw', 'wrong'); await admin.click('#login-btn'); await admin.locator('#login-msg.err').waitFor();
ok(/Incorrect/.test(await admin.textContent('#login-msg')), 'wrong password says so');
await admin.fill('#pw', PASSWORD); await admin.click('#login-btn'); await admin.locator('#admin-view').waitFor(); await settle(admin);
ok(await admin.locator('.admin-tab').count() === 7, 'seven sections in the menu');


if (part === 'security') {
  // ---- guessing the password ----
  const guesses = await Promise.all(Array.from({ length: 40 }, () => api('/api/admin', { action: 'login', password: 'nope' }, '6.6.6.6')));
  ok(guesses.filter(r => r.status === 401).length === 8 && guesses.filter(r => r.status === 429).length === 32, `40 simultaneous guesses: 8 tried, 32 refused (${guesses.filter(r => r.status === 401).length}/${guesses.filter(r => r.status === 429).length})`);
  ok((await api('/api/admin', { action: 'login', password: PASSWORD }, '6.6.6.6')).status === 429, 'even the right password waits once locked out');
  ok((await api('/api/admin', { action: 'login', password: PASSWORD }, '7.7.7.7')).status === 200, 'someone else can still log in');
  for (const [path, body] of [['/api/admin', { action: 'sign-pdf' }], ['/api/admin', { action: 'publish-decree', id: 'aaaaaaaaaaaa', description: 'x' }], ['/api/admin', { action: 'save-content', section: 'text', data: {} }]]) ok((await api(path, body)).status === 401, `${body.action} needs a login`);

  // ---- storage outage ----
  await tab('contact'); await admin.fill('#ct-address', 'Precious address'); await admin.click('#ct-save-btn'); await saved('#contact-msg');
  const stored = store.files.get('site/content.json').body.toString(); store.down = true;
  ok(/Clarity you can build on/.test(await textOf('/', '[data-i18n="hero_quote_2"]')) && (await fetch(web.url + '/api/content')).status === 503, 'visitors keep the full site when storage is down');
  let failed = false; try { await build(join(tmp, 'x'), store); } catch { failed = true; } ok(failed, 'a build without its content stops instead of publishing');
  await admin.reload(); await admin.locator('#msg.err').waitFor(); store.down = false;
  await tab('contact'); await admin.click('#ct-save-btn'); await admin.locator('#contact-msg.err').waitFor();
  ok(/could not be loaded/.test(await admin.textContent('#msg')) && store.files.get('site/content.json').body.toString() === stored, 'after a failed load the admin warns and refuses to save over the content');
  await admin.reload(); await settle(admin); ok(await admin.inputValue('#ct-address') === 'Precious address', 'and a refresh brings everything back');
}

if (part === 'content') {
  // ---- wording ----
  await tab('wording');
  await admin.fill('#text-search', 'hero_quote_1');
  const quote = admin.locator('textarea[data-tk="hero_quote_1"][data-tl="en"]'), before = await quote.inputValue();
  await quote.fill('Edited by Elie <b>today</b>'); await admin.click('#text-save-btn'); await saved('#text-msg');
  ok(await textOf('/', '[data-i18n="hero_quote_1"]') === 'Edited by Elie today', 'new wording is on the site without a rebuild');
  ok(await textOf('/fr', '[data-i18n="hero_quote_1"]') !== 'Edited by Elie today', 'and only in the edited language');

  // ---- pictures: a 12 megapixel photo, far over the platform's upload limit ----
  await tab('pictures');
  const photo = await admin.evaluate(async () => { const c = document.createElement('canvas'); c.width = 4032; c.height = 3024; const x = c.getContext('2d'), d = x.createImageData(4032, 3024); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(new Uint8Array(d.data.buffer, i, Math.min(65536, d.data.length - i))); for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255; x.putImageData(d, 0, 0); const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); });
  writeFileSync(join(tmp, 'photo.jpg'), Buffer.from(photo, 'base64'));
  const row = admin.locator('#img-list, #admin-view').first();
  const chooser = admin.waitForEvent('filechooser');
  await row.locator('button[data-imgedit], button[data-img]').first().click(); await (await chooser).setFiles(join(tmp, 'photo.jpg'));
  await admin.waitForFunction(() => /Uploaded|failed/.test(document.querySelector('#img-msg').textContent), null, { timeout: 30000 });
  ok(/Uploaded/.test(await admin.textContent('#img-msg')), `a ${(Buffer.from(photo, 'base64').length / 1048576).toFixed(0)} MB phone photo uploads: ${await admin.textContent('#img-msg')}`);
  await admin.click('#img-save-btn'); await saved('#img-msg');
  const images = JSON.parse(store.files.get('site/content.json').body).images, imgKey = Object.keys(images)[0];
  { const f = store.files.get(images[imgKey].split('/decrees/')[1]); ok(f && f.body.length < 4.5 * 1048576, `stored at ${f && (f.body.length / 1048576).toFixed(1)} MB as ${f && f.type}`); }
  { const p = await visit('/'); const el = p.locator(`[data-img-key="${imgKey}"]`); ok(imgKey.startsWith('hero_slide') && (await el.getAttribute('style')).includes(images[imgKey]), `new ${imgKey} is on the homepage`); await p.context().close(); }

  // ---- decrees ----
  await tab('decrees');
  writeFileSync(join(tmp, 'scan.pdf'), Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(6 * 1048576)])); writeFileSync(join(tmp, 'fake.pdf'), 'not a pdf');
  await admin.fill('#number', '3402'); await admin.fill('#origin', 'Ministry of Finance'); await admin.fill('#description', 'Test & <i>extension</i>'); await admin.fill('#date', '2026-03-20');
  await admin.setInputFiles('#pdf', join(tmp, 'fake.pdf')); await admin.click('#upload-btn'); await admin.locator('#msg.err').waitFor();
  ok(/not a PDF/.test(await admin.textContent('#msg')) && ![...store.files.keys()].some(k => /^(pdf|meta)\//.test(k)), 'a file that is not a PDF is refused and not kept');
  await admin.setInputFiles('#pdf', join(tmp, 'scan.pdf')); await admin.click('#upload-btn'); await saved('#msg');
  ok(await admin.textContent('#count') === '1', 'a 6 MB scan is published');
  ok(/Decree #3402, Test & <i>extension<\/i> - Ministry of Finance.*March 20, 2026/.test(await textOf('/ministry-of-finance-decrees', '.pdf-item-main') || ''), 'and listed on the English page');
  ok(/Décret #3402.*20 mars 2026/.test(await textOf('/fr/ministry-of-finance-decrees', '.pdf-item-main') || ''), 'on the French page');
  ok(/مرسوم #3402/.test(await textOf('/ar/ministry-of-finance-decrees', '.pdf-item-main') || ''), 'on the Arabic page');
  const pdfUrl = JSON.parse([...store.files].find(([k]) => k.startsWith('meta/'))[1].body).url;
  { const p = await visit('/ministry-of-finance-decrees'); await p.click('.view-pdf-btn');
    ok(await p.locator('#pdf-modal iframe').getAttribute('src') === pdfUrl && await p.locator('#pdf-modal').isVisible(), 'on a computer the decree opens in the viewer');
    await p.keyboard.press('Escape'); ok(!await p.locator('#pdf-modal').isVisible(), 'Escape closes it');
    await p.click('.view-pdf-btn'); await p.click('.close-modal'); ok(!await p.locator('#pdf-modal').isVisible(), 'so does the cross'); await p.context().close(); }
  { const p = await visit('/ministry-of-finance-decrees', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const [popup] = await Promise.all([p.context().waitForEvent('page'), p.tap('.view-pdf-btn')]); ok(!await p.locator('#pdf-modal').isVisible() && !!popup, 'on a phone it opens the PDF itself'); await p.context().close(); }

  // ---- articles ----
  await tab('articles');
  const put = async (id, v) => { if (await admin.locator('#' + id).count()) await admin.fill('#' + id, v); };
  const ids = await admin.$$eval('[id^="a-"]', els => els.map(e => e.id));
  for (const [re, v] of [[/title.*en|en.*title/, 'Elie Writes'], [/title.*fr|fr.*title/, 'Elie écrit'], [/desc.*en|en.*desc/, 'Short summary.'], [/body.*en|en.*body/, 'First paragraph.\n\nSecond <script>paragraph</script>.']]) await put(ids.find(i => re.test(i)), v);
  await admin.click('#art-save-btn'); await saved('#art-msg');
  ok(await textOf('/insights', '.admin-card h3') === 'Elie Writes' && await textOf('/fr/insights', '.admin-card h3') === 'Elie écrit', 'a new article is listed in each language');
  { const p = await visit('/insights'); await p.click('.admin-card a.read-more'); await settle(p);
    ok(/\/insights\/elie-writes$/.test(p.url()) && await p.textContent('#article-title') === 'Elie Writes' && (await p.textContent('#article-body')).includes('Second <script>paragraph</script>.') && await p.locator('#article-body p').count() === 2, 'and opens, although its page was never built'); await p.context().close(); }
  ok(await textOf('/fr/insights/no-such-article', '#article-title') === "Cet article n'est plus disponible.", 'an unknown article says so in the page language');

  // ---- after a rebuild the same content is in the HTML itself ----
  const log = await build(dist, store);
  ok(/1 article\(s\), 1 decree/.test(log), 'the build reports what it found');
  const raw = (p) => readFileSync(join(dist, p, 'index.html'), 'utf8');
  ok(raw('').includes('Edited by Elie <b>today</b>') && raw('insights/elie-writes').includes('Elie Writes | ESO Insights') && raw('ministry-of-finance-decrees').includes('#3402'), 'rebuilt pages contain it without any script');
  ok(readFileSync(join(dist, 'sitemap.xml'), 'utf8').includes('/ar/insights/elie-writes<'), 'the new article is in the sitemap');

  // ---- undoing things on a rebuilt site ----
  await tab('wording'); await admin.fill('#text-search', 'hero_quote_1'); await quote.fill(before); await admin.click('#text-save-btn'); await saved('#text-msg');
  ok(await textOf('/', '[data-i18n="hero_quote_1"]') === before, 'restoring the original wording restores it on the site');
  await tab('decrees'); await admin.click('#list button[data-id]'); await admin.waitForFunction(() => document.querySelector('#count').textContent === '0');
  ok(/No documents published yet/.test(await textOf('/ministry-of-finance-decrees', '#decrees-list')) && ![...store.files.keys()].some(k => k.startsWith('pdf/')), 'a deleted decree disappears, PDF included');
  await tab('articles'); await admin.locator('#art-list button.btn-danger').first().click(); await admin.waitForFunction(() => document.querySelector('#art-count').textContent === '0');
  ok(await textOf('/insights/elie-writes', '#article-title') === 'This article is no longer available.', 'so does a deleted article');
}

if (part === 'settings') {
  // ---- hidden study, team, founder, contact, design ----
  const slug = 'nssf-compliance';
  await tab('articles'); await admin.uncheck(`#studies-list input[data-slug="${slug}"]`); await admin.click('#studies-save-btn'); await saved('#studies-msg');
  await tab('contact'); await admin.fill('#ct-address', 'New Street 1'); await admin.fill('#ct-pobox', '11-22'); await admin.fill('#ct-phones', '+961 1 000 111'); await admin.fill('#ct-email', 'new@eso-acc.com'); await admin.click('#ct-save-btn'); await saved('#contact-msg');
  await tab('team'); await admin.fill('#lead-name-in', 'Elie S.'); await admin.fill('#lead-role-en', 'Managing Partner'); await admin.click('#lead-save-btn'); await saved('#team-msg');
  await admin.fill('#staff-admin input[data-f="name"][data-i="0"], input[data-f="name"][data-i="0"]', 'Simon "K"'); await admin.locator('button[data-rem="6"]').click(); await admin.click('#team-save-btn'); await admin.waitForFunction(() => /Team saved/.test(document.querySelector('#team-msg').textContent));
  await tab('design'); await admin.fill('#th-accent', '#d97706'); await admin.selectOption('#th-font', 'georgia'); await admin.click('#th-save-btn'); await saved('#theme-msg');
  const everywhere = async (when) => {
    const p = await visit('/insights'); ok(!await p.locator(`a[href$="/insights/${slug}"]`).first().isVisible() && await p.locator('.insight-card:visible').count() === 21, `${when}: the hidden study is gone from the list`); await p.context().close();
    const s = await visit(`/ar/insights/${slug}`); await s.waitForURL(/\/ar\/insights$/, { timeout: 5000 }).catch(() => {}); ok(/\/ar\/insights$/.test(s.url()), `${when}: and its address leads back to the list`); await s.context().close();
    const t = await visit('/team'); ok(await t.locator('#staff-grid h3').first().textContent() === 'Simon "K"' && await t.locator('#staff-grid h3').count() === 6 && await t.textContent('#lead-name') === 'Elie S.' && await t.textContent('[data-i18n="role_founder"]') === 'Managing Partner', `${when}: team and founder updated`);
    const look = await t.evaluate(() => ({ accent: getComputedStyle(document.documentElement).getPropertyValue('--eso-accent').trim(), font: getComputedStyle(document.querySelector('#lead-name')).fontFamily })); ok(look.accent === '#d97706' && /Georgia/.test(look.font), `${when}: design applied (${JSON.stringify(look)})`); await t.context().close();
    const c = await visit('/fr/contact'); ok(await c.textContent('#contact-address') === 'New Street 1' && await c.getAttribute('#contact-email', 'href') === 'mailto:new@eso-acc.com' && await c.locator('#contact-phones a').count() === 1, `${when}: contact details updated`); await c.context().close();
    ok(await textOf('/careers', 'form.contact-form-submit') !== null && await (async () => { const k = await visit('/careers'); const a = await k.getAttribute('form.contact-form-submit', 'action'); await k.context().close(); return a; })() === 'https://formsubmit.co/new@eso-acc.com', `${when}: applications go to the new address`);
  };
  await everywhere('live');

  // ---- the same after a rebuild, this time in the HTML itself ----
  await build(dist, store);
  ok(readFileSync(join(dist, 'contact/index.html'), 'utf8').includes('"telephone":"+961 1 000 111"') && !readFileSync(join(dist, 'sitemap.xml'), 'utf8').includes(slug), 'structured data and sitemap follow');
  await everywhere('rebuilt');

  // ---- and back to the defaults on the rebuilt site ----
  await tab('articles'); await admin.check(`#studies-list input[data-slug="${slug}"]`); await admin.click('#studies-save-btn'); await saved('#studies-msg');
  await tab('design'); await admin.click('#th-reset-btn'); await admin.click('#th-save-btn'); await saved('#theme-msg');
  await admin.evaluate(async () => { for (const [section, data] of [['leadership', {}], ['team', []], ['contact', {}]]) await postAdmin({ action: 'save-content', section, data }); }); // no reset button in the admin
  { const p = await visit('/insights'); ok(await p.locator('.insight-card:visible').count() === 22, 'a study can be shown again'); await p.context().close(); }
  { const p = await visit('/team'); ok(await p.textContent('#lead-name') === 'Elie Salloum' && await p.locator('#staff-grid .team-card').count() === 7 && await p.evaluate(() => !/Georgia/.test(getComputedStyle(document.querySelector('#lead-name')).fontFamily)), 'team, founder and design can go back too'); await p.context().close(); }
}

ok(!br.problems.length, `no script errors or blocked resources: ${[...new Set(br.problems)].slice(0, 4).join(' || ')}`);
done(); await br.close(); web.close(); store.close();
