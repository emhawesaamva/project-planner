// The titles of the tests in the repository, as the security coverage test reads them.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const TITLE_CALL = /\b(?:test|it)(?:\.[A-Za-z]+)*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/gs;

/** `[{ file, title }]` for every test title in the text. */
export function titlesIn(text, file) {
  const out = [];
  for (const match of text.matchAll(TITLE_CALL)) if (match[2] !== undefined) out.push({ file, title: match[2] });
  return out;
}

const SKIP = new Set(['node_modules', '.git', 'dist', 'test-results', 'playwright-report', '.spikes', '.lanes']);
const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|js|mjs)$/;

/** Every test title under `root`, with the file path relative to it (forward slashes). */
export function collectTitles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (TEST_FILE.test(entry.name)) out.push(...titlesIn(readFileSync(full, 'utf8'), relative(root, full).split('\\').join('/')));
    }
  };
  walk(root);
  return out;
}
