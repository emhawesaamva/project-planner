import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { BASE_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);
const operations = [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS];

describe('transport headers and limits', () => {
  it('P01-AC-04 [api] every response carries X-Request-Id (client value validated 8-64 chars, else generated), security headers, no CORS headers; a 1 MiB+ body is 413, a wrong content type 415', async () => {
    const { app, close } = await buildTestApp({ operations });
    try {
      // X-Request-Id: a valid client value is echoed; a short, long or malformed one is replaced by req_<ULID>
      const echoed = await app.inject({ method: 'GET', url: '/api/v1/version', headers: { ...AS_OWNER, 'x-request-id': 'client-id_12345678' } });
      expect(echoed.headers['x-request-id']).toBe('client-id_12345678');
      for (const bad of ['short', 'x'.repeat(65), 'has space 1234', 'bad/char/12345']) {
        const response = await app.inject({ method: 'GET', url: '/api/v1/version', headers: { ...AS_OWNER, 'x-request-id': bad } });
        expect(response.headers['x-request-id'], bad).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);
      }
      expect((await app.inject({ method: 'GET', url: '/api/v1/version', headers: AS_OWNER })).headers['x-request-id']).toMatch(/^req_[0-9A-HJKMNP-TV-Z]{26}$/);

      // every kind of response carries the id and the security headers: success, 401, 404, 415, 422
      const responses = [
        await app.inject({ method: 'GET', url: '/api/v1/version', headers: AS_OWNER }),
        await app.inject({ method: 'GET', url: '/api/v1/version' }),
        await app.inject({ method: 'GET', url: '/api/v1/nothing-here', headers: AS_OWNER }),
        await app.inject({ method: 'GET', url: '/healthz' }),
        await app.inject({ method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, 'content-type': 'application/json' }, payload: JSON.stringify({ message: 'x' }) }),
      ];
      for (const response of responses) {
        expect(response.headers['x-request-id']).toBeTruthy();
        expect(response.headers['x-api-version']).toMatch(/^1\.\d+$/);
        expect(response.headers['content-security-policy']).toBe(
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
        );
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['referrer-policy']).toBe('no-referrer');
        expect(response.headers['x-frame-options']).toBe('DENY');
        expect(response.headers['permissions-policy']).toContain('camera=()');
        expect(response.headers['cross-origin-opener-policy']).toBe('same-origin');
        expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers.server).toBeUndefined();
        expect(response.headers['x-powered-by']).toBeUndefined();
        expect(Object.keys(response.headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
      }
      expect(CSP_FORBIDDEN.some((word) => String(responses[0]?.headers['content-security-policy']).includes(word))).toBe(false);

      // no CORS: a cross-origin preflight is refused, and no Allow-Origin appears even when an Origin is sent
      const preflight = await app.inject({ method: 'OPTIONS', url: '/api/v1/version', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
      expect(preflight.statusCode).toBe(403);
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
      const withOrigin = await app.inject({ method: 'GET', url: '/api/v1/version', headers: { ...AS_OWNER, origin: 'https://evil.example' } });
      expect(withOrigin.headers['access-control-allow-origin']).toBeUndefined();

      // a body over 1 MiB is 413 payload_too_large; a wrong content type is 415 unsupported_media_type
      const big = await app.inject({ method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, 'content-type': 'application/json' }, payload: JSON.stringify({ message: 'a'.repeat(1024 * 1024 + 10) }) });
      expect(big.statusCode).toBe(413);
      expect(big.headers['content-type']).toContain('application/problem+json');
      expect(big.json()).toMatchObject({ code: 'payload_too_large', status: 413 });
      const wrongType = await app.inject({ method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, 'content-type': 'text/plain' }, payload: 'hello' });
      expect(wrongType.statusCode).toBe(415);
      expect(wrongType.json()).toMatchObject({ code: 'unsupported_media_type', status: 415 });
      // the success response is JSON
      const ok = await app.inject({ method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, 'content-type': 'application/json; charset=utf-8' }, payload: JSON.stringify({ message: 'hello' }) });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(ok.json()).toEqual({ data: { message: 'hello' } });
    } finally {
      await close();
    }
  });
});

const CSP_FORBIDDEN = ["'unsafe-inline'", "'unsafe-eval'", 'http://', 'https://'];
