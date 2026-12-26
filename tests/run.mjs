// npm test: every suite at once, each with its own copy of the site.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const suites = [['pages.mjs'], ['layout.mjs'], ['cms.mjs', 'security'], ['cms.mjs', 'content'], ['cms.mjs', 'settings']];
const codes = await Promise.all(suites.map(([file, ...args]) => new Promise((ok) => {
  let out = ''; const p = spawn(process.execPath, [here(file), ...args], { timeout: 120000 });
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', (code) => { process.stdout.write(out); if (code !== 0) console.log(`FAILED: ${file} ${args.join(' ')}`); ok(code); });
})));
process.exit(codes.every(c => c === 0) ? 0 : 1);
