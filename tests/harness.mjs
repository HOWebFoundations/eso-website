// Runs the real site locally: the built pages with vercel.json's rules applied, the real
// API handlers, and an in-memory stand-in for Supabase Storage. Nothing leaves the machine.
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PASSWORD = 'test-password';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain', '.json': 'application/json', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf' };
const listen = (server) => new Promise(ok => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`)));
const bodyOf = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };

// ---- checks ----
export function checks(name) {
  let pass = 0; const failed = [];
  const ok = (cond, what) => { if (cond) pass++; else { failed.push(what); console.log(`  x ${what}`); } return !!cond; };
  return { ok, done() { console.log(`${name}: ${pass} passed, ${failed.length} failed`); process.exitCode = failed.length ? 1 : 0; } };
}

// ---- Supabase Storage, as far as this site uses it ----
export async function storage() {
  const files = new Map(); // path -> { body, type }
  const state = { files, down: false };
  const server = createServer(async (req, res) => {
    const send = (code, body, headers = {}) => { res.writeHead(code, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Content-Type': 'application/json', ...headers }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    if (req.method === 'OPTIONS') return send(200, {});
    if (state.down) return send(503, { error: 'down' });
    const p = decodeURIComponent(req.url.split('?')[0]).replace('/storage/v1/object/', '');
    const authed = req.headers.authorization === 'Bearer test-key';
    const body = await bodyOf(req);
    if (p.startsWith('upload/sign/decrees/')) {
      const path = p.slice('upload/sign/decrees/'.length);
      if (req.method === 'POST') return authed ? send(200, { url: `/object/upload/sign/decrees/${path}?token=t` }) : send(400, { statusCode: '403' });
      files.set(path, { body, type: req.headers['content-type'] }); return send(200, { Key: path });
    }
    if (p.startsWith('public/decrees/')) { const f = files.get(p.slice('public/decrees/'.length)); return f ? send(200, f.body, { 'Content-Type': f.type }) : send(400, { statusCode: '404' }); }
    if (!authed) return send(400, { statusCode: '403' });
    if (p === 'list/decrees') {
      const { prefix } = JSON.parse(body); const names = [...files.keys()].filter(k => k.startsWith(prefix)).map(k => ({ name: k.slice(prefix.length) }));
      return send(200, names.sort((a, b) => a.name.localeCompare(b.name)));
    }
    const path = p.replace('decrees/', '');
    if (req.method === 'POST') {
      if (files.has(path) && req.headers['x-upsert'] !== 'true') return send(400, { statusCode: '409', error: 'Duplicate' });
      files.set(path, { body, type: req.headers['content-type'] }); return send(200, { Key: path });
    }
    if (!files.has(path)) return send(400, { statusCode: '404', error: 'not_found' });
    if (req.method === 'DELETE') { files.delete(path); return send(200, {}); }
    const f = files.get(path), range = /bytes=0-(\d+)/.exec(req.headers.range || '');
    return send(range ? 206 : 200, range ? f.body.subarray(0, +range[1] + 1) : f.body, { 'Content-Type': f.type });
  });
  state.url = await listen(server); state.close = () => { server.closeAllConnections(); server.close(); };
  return state;
}

// ---- build ----
// (asynchronous: the build reads from the storage server running in this very process)
export async function build(dist, store) {
  const env = { ...process.env, DIST_DIR: dist };
  if (store) Object.assign(env, { SUPABASE_URL: store.url, SUPABASE_SECRET_KEY: 'test-key' });
  return (await promisify(execFile)(process.execPath, [join(ROOT, 'scripts/build-static.mjs')], { env })).stdout;
}

// ---- the site, following vercel.json ----
export async function site(dist, store) {
  const cfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
  // ":name(a|b)" and ":name" segments, and plain regular expressions such as "/(.*)"
  const compile = (src) => { const names = []; const re = src.replace(/:(\w+)(\([^)]*\))?/g, (_, n, g) => { names.push(n); return g || '([^/]+)'; }); return { re: new RegExp(`^${re}$`), names }; };
  const rules = (list) => (list || []).map(r => ({ ...r, ...compile(r.source) }));
  const redirects = rules(cfg.redirects), rewrites = rules(cfg.rewrites), headers = rules(cfg.headers);
  const target = (r, path) => { const m = r.re.exec(path); return r.destination.replace(/:(\w+)/g, (_, n) => m[1 + r.names.indexOf(n)]); };
  const fileFor = (path) => [join(dist, path), join(dist, path, 'index.html'), join(dist, path + '.html')].find(f => existsSync(f) && statSync(f).isFile());
  if (store) Object.assign(process.env, { SUPABASE_URL: store.url, SUPABASE_SECRET_KEY: 'test-key', ADMIN_PASSWORD: PASSWORD, SESSION_SECRET: 'test-secret' });

  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(req.url.split('?')[0]);
    const host = req.headers['x-test-host'] || 'eso-acc.com';
    for (const r of headers) {
      if (!r.re.test(path) || (r.has && !r.has.every(h => h.type === 'host' && new RegExp(`^${h.value}$`).test(host)))) continue;
      // the stand-in storage takes the place of *.supabase.co in the security policy
      for (const h of r.headers) res.setHeader(h.key, h.value.replaceAll('https://*.supabase.co', store ? store.url : 'https://*.supabase.co').replace('; upgrade-insecure-requests', ''));
    }
    const redirect = redirects.find(r => r.re.test(path));
    if (redirect) { res.writeHead(308, { Location: target(redirect, path) }); return res.end(); }
    if (path.startsWith('/api/')) {
      const file = join(ROOT, path + '.js');
      if (/\/_/.test(path) || !existsSync(file)) { res.writeHead(404); return res.end(); }
      if (+req.headers['content-length'] > 4.5 * 1024 * 1024) { res.writeHead(413); return res.end('FUNCTION_PAYLOAD_TOO_LARGE'); }
      res.status = (code) => { res.statusCode = code; return res; };
      return (await import(file)).default(req, res);
    }
    const rewrite = rewrites.find(r => r.re.test(path));
    const file = fileFor(path) || (rewrite && fileFor(target(rewrite, path)));
    res.writeHead(file ? 200 : 404, { 'Content-Type': TYPES[extname(file || '.html')] || 'application/octet-stream' });
    res.end(readFileSync(file || join(dist, '404.html')));
  });
  const url = await listen(server);
  return { url, close: () => { server.closeAllConnections(); server.close(); } };
}

// ---- browser: collects everything that should never happen on any page ----
export async function browser() {
  const local = '/opt/pw-browsers/chromium';
  const b = await chromium.launch({ ...(existsSync(local) ? { executablePath: local } : {}), args: ['--no-sandbox', '--disable-background-networking'] });
  const problems = [];
  async function page(opts = {}) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
    await ctx.route(/^https:\/\/(fonts\.(googleapis|gstatic)\.com|(maps|www)\.google\.com)\//, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    ctx.setDefaultTimeout(10000);
    const p = await ctx.newPage();
    p.on('pageerror', e => problems.push(`${p.url()}: ${e.message}`));
    p.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(`${p.url()}: ${m.text().slice(0, 180)}`); });
    return p;
  }
  return { page, problems, close: () => b.close() };
}
