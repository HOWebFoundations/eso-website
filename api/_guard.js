// Login throttle for the admin. Functions share no memory, so attempts are counted in
// storage: each login must first claim a numbered slot by creating an object that does
// not exist yet. Creation is atomic, so parallel requests cannot share a slot.
import crypto from 'node:crypto';
import { secret } from './_lib.js';
import { listObjects, createObject, deleteObject } from './_storage.js';

export const WINDOW_MIN = 15;
const PER_VISITOR = 8;   // wrong passwords from one address per window
const EVERYONE = 120;    // and from all addresses together, against a spread-out attack

const visitorId = (req) => {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip; // one IPv6 household is a /64
  return crypto.createHmac('sha256', secret()).update(net).digest('hex').slice(0, 16);
};

// Resolves to a function that gives the attempt back (call it when the password was
// right), or to null when this visitor has to wait.
export async function claimAttempt(req) {
  const win = Math.floor(Date.now() / (WINDOW_MIN * 60000));
  const mine = `${win}_${visitorId(req)}_`;
  const names = (await listObjects('guard/')).map(o => String(o.name || ''));
  await Promise.allSettled(names.filter(n => parseInt(n, 10) < win).slice(0, 25).map(n => deleteObject('guard/' + n)));
  if (names.filter(n => n.startsWith(`${win}_`)).length >= EVERYONE) return null;
  for (let i = names.filter(n => n.startsWith(mine)).length; i < PER_VISITOR; i++) {
    const path = `guard/${mine}${i}.json`;
    if (await createObject(path)) return () => deleteObject(path);
  }
  return null;
}
