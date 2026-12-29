// `pnpm dev` (OPS-106): database, API and web with hot reload. Loads .env.development (created by setup:env on first
// run) and refuses to start with NODE_ENV=production.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (process.env.NODE_ENV === 'production') {
  process.stderr.write('dev: refusing to start with NODE_ENV=production\n');
  process.exit(1);
}
if (!existsSync('.env.development')) spawnSync('node', ['tools/setup-env.mjs'], { stdio: 'inherit' });
const db = spawnSync('pnpm', ['db:up'], { stdio: 'inherit' });
if (db.status !== 0) process.stderr.write('dev: the database did not start; /healthz still works, nothing else will\n');

const children = [
  spawn('pnpm', ['--filter', '@pp/api', 'dev'], { stdio: 'inherit' }),
  spawn('pnpm', ['--filter', '@pp/web', 'dev'], { stdio: 'inherit' }),
];
const stop = () => children.forEach((child) => child.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', (code) => { if (code) { stop(); process.exit(code); } });
process.stdout.write('dev: web http://127.0.0.1:5173  api http://127.0.0.1:3000/healthz\n');
