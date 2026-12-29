// OPS-003, SEC-200, SEC-651: the secret scanner (in-house; gitleaks is a global install, which OPS-100 rules out).
// Patterns are assembled from parts so that this file does not match itself.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DASHES = '-'.repeat(5);
export const PATTERNS = [
  { name: 'api-token-pat', regex: new RegExp(`(?<![A-Za-z0-9])pp_pat_[A-Za-z0-9_-]{43}`) }, // SEC-200
  { name: 'simple-mode-token', regex: new RegExp(`(?<![A-Za-z0-9])pp_[A-Za-z0-9_-]{32,}`) }, // SEC-651
  { name: 'pem-block', regex: new RegExp(`${DASHES}BEGIN `) },
  { name: 'uri-with-credentials', regex: /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|amqp|redis):\/\/[^/\s:@'"]+:[^@\s'"]+@/ },
];

/** Names of the patterns found in `text`. */
export function scanText(text) {
  return PATTERNS.filter((pattern) => pattern.regex.test(text)).map((pattern) => pattern.name);
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'test-results', 'playwright-report', '.spikes']);

function listDirectory(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(relative(root, full));
    }
  };
  walk(root);
  return out;
}

/** Files to scan: tracked plus untracked-not-ignored in a git work tree, else every file of the directory. */
export function listFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\0').filter(Boolean);
  } catch {
    return listDirectory(root);
  }
}

/** The one committed file allowed to hold fake token-shaped examples (OPS-003). */
const ALLOWED = new Set(['.env.example']);

/** Scans a directory tree; returns `[{ file, pattern }]` (never the matched text). */
export function scanTree(root) {
  const findings = [];
  for (const file of listFiles(root)) {
    if (ALLOWED.has(file)) continue;
    const full = join(root, file);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue; // deleted in the work tree
    }
    if (!stat.isFile() || stat.size > 2_000_000) continue;
    const text = readFileSync(full, 'utf8');
    if (text.includes('\0')) continue; // binary
    for (const pattern of scanText(text)) findings.push({ file, pattern });
  }
  return findings;
}
