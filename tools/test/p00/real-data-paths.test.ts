import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRealDataPaths } from '../../lib/real-data-paths.mjs';

const root = new URL('../../../', import.meta.url).pathname;

function repo(gitignore: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'pp-realdata-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  writeFileSync(join(dir, '.gitignore'), gitignore);
  return dir;
}

describe('MIG-026 real-data controls', () => {
  it('MIG-026 fails closed: wrong entry, tracked file, staged file and a non-repository all fail; this repository passes', () => {
    const good = '/fixtures/wiki-snapshot/\n/migrate-out/\n';
    const dirs: string[] = [];
    try {
      const ok = repo(good);
      dirs.push(ok);
      expect(checkRealDataPaths(ok)).toEqual([]);
      // (b) a wrong entry that carries a leading app/ folder does not match the real path
      const wrong = repo('app/fixtures/wiki-snapshot/\n/migrate-out/\n');
      dirs.push(wrong);
      const wrongProblems = checkRealDataPaths(wrong).join('\n');
      expect(wrongProblems).toContain('lacks the root-anchored entry /fixtures/wiki-snapshot/');
      expect(wrongProblems).toContain('(b)');
      // (a) a tracked file under a real-data folder, forced past the ignore rule
      const tracked = repo(good);
      dirs.push(tracked);
      mkdirSync(join(tracked, 'migrate-out'));
      writeFileSync(join(tracked, 'migrate-out/report.txt'), 'x');
      execFileSync('git', ['add', '-f', 'migrate-out/report.txt'], { cwd: tracked });
      expect(checkRealDataPaths(tracked).join('\n')).toContain('(a)');
      // the pre-commit mode also refuses staged paths
      expect(checkRealDataPaths(tracked, { staged: true }).join('\n')).toContain('staged paths');
      // (c) not a git work tree: never passes by finding nothing
      const bare = mkdtempSync(join(tmpdir(), 'pp-realdata-bare-'));
      dirs.push(bare);
      expect(checkRealDataPaths(bare).join('\n')).toContain('(c)');
    } finally {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    }
    expect(checkRealDataPaths(root, { staged: true })).toEqual([]);
  });
});
