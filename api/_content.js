// CMS reads, shared by the public API and the static build so both always see the
// same data in the same order (their revisions are compared by the live pages).
import crypto from 'node:crypto';
import { listObjects, fetchJson } from './_storage.js';
import { json } from './_lib.js';

export const rev = (data) => crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 12);

async function readAll(prefix) {
  const objs = await listObjects(prefix);
  const items = await Promise.all(objs.filter(o => o.name && o.name.endsWith('.json')).map(o => fetchJson(prefix + o.name)));
  return items.filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// Overrides saved from the admin: text, images, team, leadership, contact, theme, studies.
export async function getContent() {
  const c = await fetchJson('site/content.json');
  return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
}

export const getArticles = () => readAll('articles/');

export async function getDecrees() {
  return (await readAll('meta/')).map(m => ({
    id: m.id || '',
    number: m.number || m.karar || '',
    type: m.type || 'Decree',
    origin: m.origin || '',
    description: m.description || m.title || '',
    date: m.date || '',
    url: m.url || '',
  }));
}

// GET handler for one of the reads above.
//   /api/x         the data itself, never cached (the admin must see what it just saved)
//   /api/x?live=1  { rev, data } for the public pages, held for 15 seconds at the edge
// When storage cannot be reached it answers 503, never an empty result: an empty
// result would make the site drop content and let the admin save over it.
export const endpoint = (read) => async function handler(req, res) {
  if (req.method !== 'GET') { json(res, 405, { error: 'method_not_allowed' }); return; }
  const live = /[?&]live=1(&|$)/.test(req.url || '');
  try {
    const data = await read();
    res.setHeader('Cache-Control', live ? 'public, max-age=0, s-maxage=15' : 'no-store');
    json(res, 200, live ? { rev: rev(data), data } : data);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    json(res, 503, { error: 'unavailable' });
  }
};
