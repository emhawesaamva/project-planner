import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guardWiki } from '../../lib/guard-wiki.mjs';

const root = new URL('../../../', import.meta.url).pathname;
// The variable's name is assembled so that no line of this file refers to it (the guard scans this file too).
const VAR = ['PP_LIVE', 'WIKI', 'ROOT'].join('_');

function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'pp-guard-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

describe('guard:wiki', () => {
  it('P00-AC-19 [unit] fails when a tracked file or script contains the legacy wiki root or writes under it; with PP_LIVE_WIKI_ROOT unset it exits non-zero (live_wiki_root_unset)', () => {
    // a synthetic temporary directory stands in for the wiki: the real path is never used
    const wikiRoot = mkdtempSync(join(tmpdir(), `pp-legacy-wiki-${randomBytes(3).toString('hex')}-`));
    const dirs: string[] = [wikiRoot];
    try {
      // clean tree passes
      const clean = repoWith({ 'README.md': 'nothing here\n', 'scripts/read.mjs': `import { readFileSync } from 'node:fs';\nreadFileSync(process.env.${VAR} + '/a.md');\n` });
      dirs.push(clean);
      expect(guardWiki({ root: clean, wikiRoot })).toEqual({ ok: true, findings: [] });

      // a tracked file that holds the root fails, whatever the file type
      const holder = repoWith({ 'docs/notes.md': `see ${wikiRoot}/page.md\n` });
      dirs.push(holder);
      const held = guardWiki({ root: holder, wikiRoot });
      expect(held.ok).toBe(false);
      expect(held.findings[0]).toMatchObject({ file: 'docs/notes.md', reason: 'contains the legacy wiki root' });

      // a script that opens a path under the root for writing fails, also when only the environment variable names it
      const writers: Record<string, string> = {
        'a.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.${VAR} + '/x.md', 'x');\n`,
        'b.sh': `echo hi > "$${VAR}/x.md"\n`,
        'c.sh': `git -C "$${VAR}" commit -am x\n`,
        'd.py': `open(os.environ['${VAR}'] + '/x.md', 'w')\n`,
      };
      const writing = repoWith(writers);
      dirs.push(writing);
      const found = guardWiki({ root: writing, wikiRoot });
      expect(found.ok).toBe(false);
      for (const name of ['a.mjs', 'b.sh', 'c.sh', 'd.py']) expect(found.findings.some((f: { file: string }) => f.file === name), name).toBe(true);

      // read-only git against the wiki is not a write (GR-01 allows rev-parse, log, show to the snapshot step)
      const reading = repoWith({ 'snap.sh': `git -C "$${VAR}" rev-parse HEAD\n` });
      dirs.push(reading);
      expect(guardWiki({ root: reading, wikiRoot }).ok).toBe(true);

      // unset or empty: refuses with a named code
      expect(guardWiki({ root: clean, wikiRoot: undefined })).toMatchObject({ ok: false, code: 'live_wiki_root_unset' });
      expect(guardWiki({ root: clean, wikiRoot: '' })).toMatchObject({ ok: false, code: 'live_wiki_root_unset' });

      // the real command: exit non-zero and the code on stderr with the variable unset; exit 0 on a clean tree with it set
      const env = { PATH: process.env.PATH ?? '' };
      const bare = spawnSync(process.execPath, [join(root, 'tools/guard-wiki.mjs')], { cwd: clean, env, encoding: 'utf8' });
      expect(bare.status).not.toBe(0);
      expect(bare.stderr).toContain('live_wiki_root_unset');
      const set = spawnSync(process.execPath, [join(root, 'tools/guard-wiki.mjs')], { cwd: clean, env: { ...env, [VAR]: wikiRoot }, encoding: 'utf8' });
      expect(set.status).toBe(0);
      const dirty = spawnSync(process.execPath, [join(root, 'tools/guard-wiki.mjs')], { cwd: holder, env: { ...env, [VAR]: wikiRoot }, encoding: 'utf8' });
      expect(dirty.status).not.toBe(0);

      // this repository itself: with a synthetic root set, nothing tracked holds it and no script writes under it
      const own = guardWiki({ root, wikiRoot });
      expect(own.findings).toEqual([]);
    } finally {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    }
  });
});
