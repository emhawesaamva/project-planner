import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanText, scanTree } from '../../lib/secret-scan.mjs';

const root = new URL('../../../', import.meta.url).pathname;

describe('secret scanner', () => {
  it('P00-AC-17 [unit] flags a planted fake pp_pat_ token and a BEGIN block, passes the clean tree, and the pre-commit hook is installed', () => {
    // planted values are assembled at run time, so this file holds neither shape
    const token = ['pp', 'pat', randomBytes(32).toString('base64url')].join('_');
    expect(token).toHaveLength(50);
    const block = `${'-'.repeat(5)}BEGIN ${['PRIVATE', 'KEY'].join(' ')}${'-'.repeat(5)}\nabc\n`;
    const dir = mkdtempSync(join(tmpdir(), 'pp-secrets-'));
    try {
      writeFileSync(join(dir, 'clean.txt'), 'nothing to see here\nPP_API_TOKEN=${PP_API_TOKEN}\n');
      expect(scanTree(dir)).toEqual([]);
      writeFileSync(join(dir, 'token.txt'), `key = ${token}\n`);
      writeFileSync(join(dir, 'pem.txt'), block);
      const findings = scanTree(dir).map((f) => `${f.file}:${f.pattern}`).sort();
      expect(findings).toContain('token.txt:api-token-pat');
      expect(findings).toContain('pem.txt:pem-block');
      // the simple-mode token shape of SEC-651 is recognised too, and a connection string with credentials
      expect(scanText(`x ${['pp', randomBytes(32).toString('base64url')].join('_')}`)).toContain('simple-mode-token');
      expect(scanText(`${['mongodb', '://'].join('')}user:pw@host/db`)).toContain('uri-with-credentials');
      expect(scanText('pp_test_abc123_0 and PP_API_TOKEN=${PP_API_TOKEN}')).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // the real tree is clean (tracked plus untracked-not-ignored files)
    expect(scanTree(root)).toEqual([]);
    // the hook is installed: core.hooksPath points at the tracked, executable hook that runs the scan
    expect(execFileSync('git', ['config', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).trim()).toBe('.githooks');
    expect(existsSync(join(root, '.githooks/pre-commit'))).toBe(true);
    expect(statSync(join(root, '.githooks/pre-commit')).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(root, '.githooks/pre-commit'), 'utf8')).toContain('tools/secrets.mjs');
  });
});
