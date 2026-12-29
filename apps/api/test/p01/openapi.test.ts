import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Validator } from '@seriousme/openapi-schema-validator';
import openapiTS, { astToString } from 'openapi-typescript';
import { z } from 'zod';
import { APP_NAME } from '@pp/schema';
import { afterAll, describe, expect, it } from 'vitest';
import { API_MINOR } from '../../src/api-version.ts';
import { generateOpenApi, serialiseOpenApi } from '../../src/openapi/generate.ts';
import { validateExamples } from '../../src/openapi/examples.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';

afterAll(dropTestDbs);

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const COMMITTED = readFileSync(new URL('../../openapi/openapi.json', import.meta.url), 'utf8');
const COMMITTED_CLIENT = readFileSync(new URL('../../../web/src/api/generated/schema.d.ts', import.meta.url), 'utf8');

/** A JSON object whose members are looked up by name; the document is data, so the test walks it loosely. */
interface Obj {
  [key: string]: Obj;
}

function build(operations: readonly OperationDef[] = PRODUCTION_OPERATIONS): Obj {
  return generateOpenApi(operations, { productName: APP_NAME, minor: API_MINOR }) as unknown as Obj;
}

/** Walks a path of members and fails the test when one is missing. */
function at(node: Obj, ...path: string[]): Obj {
  let current = node;
  for (const key of path) {
    const next = current[key];
    if (next === undefined) throw new Error(`missing ${path.join('.')} at ${key}`);
    current = next;
  }
  return current;
}

function byId(name: string): OperationDef {
  const found = PRODUCTION_OPERATIONS.find((operation) => operation.name === name);
  if (!found) throw new Error(`no operation ${name}`);
  return found;
}

describe('the OpenAPI document', () => {
  it('P01-AC-02 [api] openapi.json is valid OpenAPI 3.1, deterministic, equal to the committed file, includes the API-111 components and an example per operation; it and /api/docs require a principal', async () => {
    const document = build();
    // valid OpenAPI 3.1
    expect(document['openapi']).toBe('3.1.0');
    const verdict = await new Validator().validate(document);
    expect(verdict.valid, JSON.stringify(verdict)).toBe(true);
    // the validator rejects a broken document (the gate is not vacuous)
    expect((await new Validator().validate({ ...document, paths: { '/x': { get: { responses: 7 } } } })).valid).toBe(false);

    // deterministic: no timestamps, stable key order, two generations equal; operations sorted by path then method
    expect(serialiseOpenApi(build())).toBe(serialiseOpenApi(build()));
    expect(serialiseOpenApi(build([...PRODUCTION_OPERATIONS].reverse()))).toBe(serialiseOpenApi(document));
    expect(Object.keys(at(document, 'paths'))).toEqual([...Object.keys(at(document, 'paths'))].sort());

    // equal to the committed file, byte for byte; info.version is 1.<minor> (API-120)
    expect(serialiseOpenApi(document)).toBe(COMMITTED);
    expect(at(document, 'info', 'version')).toBe(`1.${API_MINOR}`);
    expect(document['servers']).toEqual([{ url: '/api/v1' }]);

    // API-111 components, extensions and examples
    const components = at(document, 'components');
    expect(Object.keys(at(components, 'securitySchemes')).sort()).toEqual(['bearerAuth', 'cookieAuth']);
    expect(at(components, 'securitySchemes', 'cookieAuth')).toEqual({ type: 'apiKey', in: 'cookie', name: '__Host-pp_session' });
    expect(at(components, 'securitySchemes', 'bearerAuth', 'scheme')).toBe('bearer');
    expect(Object.keys(at(components, 'parameters')).sort()).toEqual(['AsOf', 'Audience', 'Compact', 'Cursor', 'Expand', 'Fields', 'IdempotencyKey', 'IfMatch', 'Limit', 'Sort', 'XRequestId']);
    for (const header of ['ETag', 'Location', 'X-Request-Id', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Idempotent-Replayed']) expect(at(components, 'headers')[header], header).toBeDefined();
    expect(at(components, 'schemas', 'Problem')).toBeDefined();
    expect(at(components, 'responses', 'Problem401', 'content', 'application/problem+json')).toBeDefined();
    let operationsSeen = 0;
    for (const [path, item] of Object.entries(at(document, 'paths'))) {
      for (const [method, operation] of Object.entries(item).filter(([name]) => name !== 'servers')) {
        operationsSeen += 1;
        for (const key of ['x-pp-required-role', 'x-pp-required-scopes', 'x-pp-session-only', 'x-pp-mcp-tool', 'x-pp-idempotency', 'x-pp-rate-limit', 'x-pp-audit', 'x-pp-audience', 'x-pp-since']) {
          expect(key in operation, `${method} ${path} ${key}`).toBe(true);
        }
        expect('security' in operation, `${method} ${path} security`).toBe(true);
        const examples = Object.values(at(operation, 'responses')).flatMap((response) => Object.values(response.content ?? {}).flatMap((media) => Object.keys(media.examples ?? {})));
        expect(examples.length, `${method} ${path} examples`).toBeGreaterThan(0);
      }
    }
    expect(operationsSeen).toBe(PRODUCTION_OPERATIONS.length);
    // public operations declare `security: []`; the others offer both schemes
    expect(at(document, 'paths', '/healthz', 'get', 'security')).toEqual([]);
    expect(at(document, 'paths', '/version', 'get', 'security')).toEqual([{ bearerAuth: [] }, { cookieAuth: [] }]);

    // a failing example fails the build (API-111 (4))
    const broken: OperationDef = { ...byId('system.version'), examples: [{ name: 'wrong', response: { data: { installationName: 7 } } }] };
    expect(validateExamples([broken])[0]).toMatch(/system\.version example "wrong": response data is invalid/);
    expect(validateExamples(PRODUCTION_OPERATIONS)).toEqual([]);

    // the live document equals the committed file and needs a principal (SEC-061, API-112)
    const { app, close } = await buildTestApp({ operations: PRODUCTION_OPERATIONS, resolvePrincipal: undefined });
    try {
      const anonymous = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.headers['content-type']).toContain('application/problem+json');
      const live = await app.inject({ method: 'GET', url: '/api/v1/openapi.json', headers: AS_OWNER });
      expect(live.statusCode).toBe(200);
      expect(live.body).toBe(COMMITTED);
      expect(live.headers['content-security-policy']).toContain("default-src 'none'");

      // /api/docs: a browser without a session is sent to the application (`/`: there is no /login route, REL-111), an API client gets 401, nothing is served anonymously
      const browser = await app.inject({ method: 'GET', url: '/api/docs', headers: { accept: 'text/html' } });
      expect(browser.statusCode).toBe(302);
      expect(browser.headers.location).toBe('/');
      for (const url of ['/api/docs/', '/api/docs/json', '/api/docs/yaml', '/api/docs/static/swagger-initializer.js', '/api/docs/static/swagger-ui-bundle.js']) {
        const denied = await app.inject({ method: 'GET', url, headers: { accept: 'application/json' } });
        expect(denied.statusCode, url).toBe(401);
      }
      const page = await app.inject({ method: 'GET', url: '/api/docs/', headers: { ...AS_OWNER, accept: 'text/html' } });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('swagger-initializer.js');
      expect(page.headers['content-security-policy']).toContain("default-src 'none'");
      expect(page.headers['content-security-policy']).not.toContain('unsafe-inline');
      const initializer = await app.inject({ method: 'GET', url: '/api/docs/static/swagger-initializer.js', headers: AS_OWNER });
      expect(initializer.statusCode).toBe(200);
      // the reference reads /api/v1/openapi.json and never offers "try it out" (API-112)
      expect(initializer.body).toContain('/api/v1/openapi.json');
      expect(initializer.body).toContain('supportedSubmitMethods');
      const bundle = await app.inject({ method: 'GET', url: '/api/docs/static/swagger-ui-bundle.js', headers: AS_OWNER });
      expect(bundle.statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/docs/json', headers: AS_OWNER })).statusCode).toBe(200);
    } finally {
      await close();
    }
  });

  it('P01-AC-03 [unit] pnpm api:client output equals the committed client; a deliberately changed Zod field makes openapi:check fail', async () => {
    // the scripts, run for real: both exit 0 on the committed state
    const check = spawnSync(process.execPath, ['--import', 'tsx', 'tools/api-openapi.ts', '--check'], { cwd: ROOT, encoding: 'utf8' });
    expect(check.status, check.stderr).toBe(0);
    const client = spawnSync(process.execPath, ['tools/api-client.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
    expect(client.status, client.stderr).toBe(0);
    // the client regenerated from the committed document equals the committed client (API-115 b)
    expect(astToString(await openapiTS(new URL('../../openapi/openapi.json', import.meta.url)))).toBe(COMMITTED_CLIENT);

    // a deliberately changed Zod field changes the document (so `openapi:check` would fail) and the client
    const version = byId('system.version');
    const changed: OperationDef = {
      ...version,
      output: z.strictObject({ installationName: z.string().nullable(), appVersion: z.string(), apiVersion: z.string(), build: z.string(), serverTime: z.string(), extra: z.string() }),
      examples: [],
    };
    const operations = PRODUCTION_OPERATIONS.map((operation) => (operation.name === 'system.version' ? changed : operation));
    const mutated = serialiseOpenApi(build(operations));
    expect(mutated).not.toBe(COMMITTED);
    expect(mutated).toContain('"extra"');
    const mutatedClient = astToString(await openapiTS(JSON.parse(mutated)));
    expect(mutatedClient).not.toBe(COMMITTED_CLIENT);
  }, 60_000);
});
