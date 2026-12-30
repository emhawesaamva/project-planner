// SEC-345, SEC-340 (R1-SHELL): the SPA is served with the security headers, client-side routes answer index.html,
// hashed assets are immutable, and the API paths keep their JSON 404.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';

afterAll(dropTestDbs);

describe('SPA serving', () => {
  it('serves index.html for client routes with the security headers, immutable hashed assets, and keeps API 404s as problems', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pp-spa-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>spa</title>');
    writeFileSync(join(root, 'assets', 'index-abc.js'), 'export {}');
    writeFileSync(join(root, '.secret'), 'no');
    const { app, close } = await buildTestApp({ webRoot: root });
    try {
      const page = await app.inject({ method: 'GET', url: '/roadmap?zoom=month', headers: { accept: 'text/html,application/xhtml+xml' } });
      expect(page.statusCode, page.body).toBe(200);
      expect(page.body).toContain('<title>spa</title>');
      expect(page.headers['cache-control']).toBe('no-cache');
      expect(page.headers['content-security-policy']).toContain("default-src 'none'");
      expect(page.headers['content-security-policy']).not.toContain('unsafe-inline');
      expect(page.headers['x-content-type-options']).toBe('nosniff');

      const root1 = await app.inject({ method: 'GET', url: '/' });
      expect(root1.statusCode).toBe(200);
      expect(root1.headers['cache-control']).toBe('no-cache');
      expect(root1.headers['content-security-policy']).toContain("default-src 'none'");

      const asset = await app.inject({ method: 'GET', url: '/assets/index-abc.js' });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');

      // the file of a page that a later build has replaced: a 404 that is not kept, never index.html (a browser would take that for the script)
      const gone = await app.inject({ method: 'GET', url: '/assets/People-old.js', headers: { accept: '*/*' } });
      expect(gone.statusCode).toBe(404);
      expect(gone.headers['cache-control']).toBe('no-store');
      expect(gone.body).not.toContain('<title>spa</title>');

      // not a page request: no fallback; API and MCP paths keep the problem document; dotfiles are denied; only GET falls back
      expect((await app.inject({ method: 'GET', url: '/roadmap', headers: { accept: 'application/json' } })).statusCode).toBe(404);
      const api = await app.inject({ method: 'GET', url: '/api/v1/nothing-here', headers: { ...AS_OWNER, accept: 'text/html' } });
      expect(api.statusCode).toBe(404);
      expect(api.headers['content-type']).toContain('application/problem+json');
      expect((await app.inject({ method: 'GET', url: '/mcp/x', headers: { ...AS_OWNER, accept: 'text/html' } })).headers['content-type']).toContain('application/problem+json');
      const dot = await app.inject({ method: 'GET', url: '/.secret' });
      expect(dot.statusCode).not.toBe(200);
      expect(dot.body).not.toBe('no');
      expect((await app.inject({ method: 'POST', url: '/roadmap', headers: { accept: 'text/html' } })).statusCode).not.toBe(200);
    } finally {
      await close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
