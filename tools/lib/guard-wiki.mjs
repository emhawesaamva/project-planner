// `pnpm guard:wiki` (GR-01, GR-02, MIG-027, ruling Q29): the legacy wiki's path is written in no tracked file, and no
// script opens a path under it for writing. The path is the value of PP_LIVE_WIKI_ROOT; there is no default and no
// exception, so with the variable unset the guard refuses to run (`live_wiki_root_unset`).
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from './secret-scan.mjs';

const SCRIPT_FILE = /\.(mjs|cjs|js|ts|sh|bash|zsh|py|rb|pl)$/;
const SHELL_FILE = /\.(sh|bash|zsh)$/;
const WIKI_REFERENCE = /PP_LIVE_WIKI_ROOT/;
// A call that writes, removes, moves, creates or changes something on disk, or runs a process (checked per line, and the
// wiki reference must sit on the same line: a heuristic that cannot follow a path through a variable).
const WRITE_CALL = /\b(writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|mkdir(?:Sync)?|rm(?:Sync)?|rmdir(?:Sync)?|unlink(?:Sync)?|remove|rename(?:Sync)?|copyFile(?:Sync)?|cp(?:Sync)?|truncate(?:Sync)?|symlink(?:Sync)?|chmod(?:Sync)?|open(?:Sync)?|execFile(?:Sync)?|execSync|spawn(?:Sync)?)\s*\(/;
// Shell: a redirect into, or a mutating command on, a path built from the wiki variable.
const SHELL_WRITE = /(?:>>?\s*["']?\$\{?\w*WIKI)|(?:\b(?:rm|mv|cp|touch|tee|mkdir|chmod|ln)\s[^\n]*\$\{?\w*WIKI)/;
// Git against the wiki may only read (rev-parse, log, show; GR-01).
const GIT_ON_WIKI = /\bgit\s+(?:-C\s+\S*WIKI\S*|[^\n]*WIKI[^\n]*)/;
const GIT_READ_ONLY = /\bgit\s+-C\s+\S+\s+(?:rev-parse|log|show)\b/;

/**
 * @param {{ root: string, wikiRoot: string | undefined }} options
 * @returns {{ ok: boolean, code?: string, findings: { file: string, line?: number, reason: string }[] }}
 */
export function guardWiki({ root, wikiRoot }) {
  if (wikiRoot === undefined || wikiRoot === '') return { ok: false, code: 'live_wiki_root_unset', findings: [] };
  const findings = [];
  for (const file of listFiles(root)) {
    const full = join(root, file);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 5_000_000) continue;
    const text = readFileSync(full, 'utf8');
    if (text.includes('\0')) continue;
    if (text.includes(wikiRoot)) findings.push({ file, reason: 'contains the legacy wiki root' });
    if (SCRIPT_FILE.test(file)) {
      text.split('\n').forEach((line, index) => {
        const refersToWiki = line.includes(wikiRoot) || WIKI_REFERENCE.test(line);
        if (!refersToWiki) return;
        const writes =
          WRITE_CALL.test(line) ||
          (SHELL_FILE.test(file) && SHELL_WRITE.test(line)) ||
          (SHELL_FILE.test(file) && GIT_ON_WIKI.test(line) && !GIT_READ_ONLY.test(line));
        if (writes) findings.push({ file, line: index + 1, reason: 'a script opens a path under the legacy wiki root for writing' });
      });
    }
  }
  return { ok: findings.length === 0, findings };
}
