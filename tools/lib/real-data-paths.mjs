// MIG-026: git control of real data. Fails closed; paths are relative to the repository root. The two folders hold real
// data (the wiki snapshot) and the importer's output; nothing under them may be tracked, staged, or left un-ignored.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REAL_DATA_FOLDERS = ['fixtures/wiki-snapshot', 'migrate-out'];
const REQUIRED_ENTRIES = REAL_DATA_FOLDERS.map((folder) => `/${folder}/`);

const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

/** @returns {string[]} problems; empty means the controls hold. `staged` also refuses staged paths (the pre-commit hook). */
export function checkRealDataPaths(root, { staged = false } = {}) {
  const problems = [];
  const inside = git(root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.error || inside.status !== 0 || inside.stdout.trim() !== 'true') {
    return ['(c) git cannot run here or this is not a git work tree: the check never passes by finding nothing to check'];
  }
  // the root-anchored entries must be in .gitignore (an `app/...` entry in a repo rooted at app/ would not match)
  let ignoreFile = '';
  try {
    ignoreFile = readFileSync(join(root, '.gitignore'), 'utf8');
  } catch {
    problems.push('.gitignore is missing');
  }
  const lines = ignoreFile.split('\n').map((line) => line.trim());
  for (const entry of REQUIRED_ENTRIES) if (!lines.includes(entry)) problems.push(`.gitignore lacks the root-anchored entry ${entry}`);
  // (a) nothing tracked under either folder
  const tracked = git(root, ['ls-files', '--', ...REAL_DATA_FOLDERS]);
  if (tracked.status !== 0) problems.push('(c) git ls-files failed');
  else if (tracked.stdout.trim() !== '') problems.push(`(a) tracked files under a real-data folder: ${tracked.stdout.trim().split('\n').length}`);
  // (b) the entries match the real paths
  for (const probe of ['fixtures/wiki-snapshot/x/y', 'migrate-out/x']) {
    const ignored = git(root, ['check-ignore', '-q', probe]);
    if (ignored.status !== 0) problems.push(`(b) git check-ignore does not match ${probe}: the entry does not match the real path`);
  }
  if (staged) {
    const list = git(root, ['diff', '--cached', '--name-only', '--', ...REAL_DATA_FOLDERS]);
    if (list.status !== 0) problems.push('(c) git diff --cached failed');
    else if (list.stdout.trim() !== '') problems.push('staged paths under a real-data folder are refused');
  }
  return problems;
}

export function gitAvailable() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
