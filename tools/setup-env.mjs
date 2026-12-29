// `pnpm setup:env` (OPS-106, REL-113, ruling Q28): writes the git-ignored .env.development on first run with random
// secrets. Never overwrites an existing value and never prints one.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = '.env.development';
const urlSafe = (bytes) => randomBytes(bytes).toString('base64url');

const generated = {
  NODE_ENV: () => 'development',
  PP_PUBLIC_BASE_URL: () => 'http://127.0.0.1:5173',
  PP_MONGODB_URI: () => 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true',
  PP_MONGODB_DB: () => 'pp_dev',
  PP_SESSION_SECRET: () => randomBytes(48).toString('base64'),
  PP_APP_PASSWORD: () => urlSafe(18), // 24 random URL-safe characters
  PP_API_TOKEN: () => `pp_${urlSafe(32)}`, // pp_ + 43 URL-safe characters (SEC-651)
};

const existing = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '';
const present = new Set(existing.split('\n').map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1]).filter(Boolean));
const added = [];
let out = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`;
for (const [name, make] of Object.entries(generated)) {
  if (present.has(name)) continue;
  out += `${name}=${make()}\n`;
  added.push(name);
}
if (added.length > 0) writeFileSync(FILE, out, { mode: 0o600 });
process.stdout.write(added.length > 0 ? `setup:env: wrote ${added.join(', ')} to ${FILE} (values not shown)\n` : `setup:env: ${FILE} already complete, nothing changed\n`);
