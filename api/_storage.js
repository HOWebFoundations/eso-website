// Supabase Storage helpers (raw REST, no SDK needed).
// Uses SUPABASE_URL + SUPABASE_SECRET_KEY env vars. Bucket: "decrees" (public).
const BUCKET = 'decrees';

const base = () => (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = () => process.env.SUPABASE_SECRET_KEY || '';
const authHeaders = (extra = {}) => ({ Authorization: `Bearer ${key()}`, apikey: key(), ...extra });

export function publicUrl(path) {
  return `${base()}/storage/v1/object/public/${BUCKET}/${path}`;
}

export async function uploadObject(path, body, contentType) {
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }),
    body,
  });
  if (!r.ok) throw new Error(`upload ${path} failed: ${r.status} ${await r.text().catch(() => '')}`);
  return r.json().catch(() => ({}));
}

export async function listObjects(prefix) {
  const r = await fetch(`${base()}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefix, limit: 1000, sortBy: { column: 'name', order: 'asc' } }),
  });
  if (!r.ok) throw new Error(`list ${prefix} failed: ${r.status}`);
  const arr = await r.json();
  return Array.isArray(arr) ? arr : [];
}

export async function deleteObject(path) {
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  return r.ok;
}

// Create an empty marker object. False when it already exists (never overwrites).
export async function createObject(path) {
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json', 'x-upsert': 'false' }),
    body: '{}',
  });
  if (r.ok) return true;
  const e = await r.json().catch(() => ({}));
  if (r.status === 409 || String(e.statusCode) === '409') return false;
  throw new Error(`create ${path} failed: ${r.status}`);
}

// One-time URL the admin's browser uploads a file to directly. Files cannot go
// through our own functions: the platform refuses request bodies over 4.5 MB.
export async function signUpload(path) {
  const r = await fetch(`${base()}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: '{}',
  });
  if (!r.ok) throw new Error(`sign ${path} failed: ${r.status}`);
  const { url } = await r.json();
  return `${base()}/storage/v1${url}`;
}

// First bytes of a stored file as text ('' when it does not exist).
export async function readStart(path, bytes) {
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, { headers: authHeaders({ Range: `bytes=0-${bytes - 1}` }) });
  if (!r.ok) return '';
  return Buffer.from(await r.arrayBuffer()).subarray(0, bytes).toString('latin1');
}

// Parsed JSON object, or null when it does not exist. Any other failure throws:
// callers that write back what they read must never mistake an outage for "empty".
export async function fetchJson(path) {
  // Read from the authenticated object endpoint (not the /public/ CDN URL) so
  // reads are never served a stale cached copy. This gives read-after-write
  // consistency, which the content.json read-modify-write in save-content needs.
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    headers: authHeaders(),
    cache: 'no-store',
  });
  if (r.ok) return r.json();
  const e = await r.json().catch(() => ({}));
  if (r.status === 404 || String(e.statusCode) === '404') return null;
  throw new Error(`read ${path} failed: ${r.status}`);
}
