import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { lintRegistry, missingExampleKinds } from '../../src/registry/lint.ts';
import type { OperationDef } from '../../src/registry/types.ts';
import { fastifyPath } from '../../src/http/routes.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { BASE_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

/** Routes API-004 allows beside the registry: the test markers of P0 (canon gap 19), the static SPA, the docs and `/mcp` (P12b, API-004). */
const NON_REGISTRY = [/^\/__test\//, /^\/\*$/, /^\/$/, /^\/api\/docs/, /^\/api\/v1\/openapi\.json$/, /^\/mcp$/];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []));
}

describe('the operation registry', () => {
  it('P01-AC-01 [api] one definition per operation generates the Fastify route, the OpenAPI entry and the tool name; the registry lint of QA-112 passes', async () => {
    const operations: OperationDef[] = [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS];
    expect(lintRegistry(PRODUCTION_OPERATIONS)).toEqual([]);
    expect(lintRegistry(operations)).toEqual([]);

    const { app, close } = await buildTestApp({ operations });
    try {
      // (a) the route table is computed from the registry: one route per operation, none without a registry origin
      const table = app.routeTable.filter((route) => route.method !== 'HEAD');
      for (const operation of operations) {
        expect(table.some((route) => route.operation === operation.name && route.method === operation.rest.method && route.url === fastifyPath(operation)), operation.name).toBe(true);
      }
      const orphans = table.filter((route) => route.operation === null && !NON_REGISTRY.some((allowed) => allowed.test(route.url)));
      expect(orphans).toEqual([]);
      expect(table.filter((route) => route.operation !== null)).toHaveLength(operations.length);
    } finally {
      await close();
    }

    // (a) and no Fastify route is declared by hand outside the generator and the test markers: a source scan
    const declaration = /\b(?:app|fastify|server)\.(?:get|post|put|patch|delete|head|options|route)\(/;
    // API-004: `/mcp` is not a registry operation; its one route declaration is the MCP adapter's (P12a).
    const allowedFiles = ['http/routes.ts', 'app.ts', 'openapi/routes.ts', 'mcp/adapter.ts'];
    const offenders = sourceFiles(new URL('../../src', import.meta.url).pathname)
      .filter((file) => declaration.test(readFileSync(file, 'utf8')))
      .filter((file) => !allowedFiles.some((allowed) => file.endsWith(allowed)));
    expect(offenders).toEqual([]);

    // (b), (c): the lint finds what it is meant to find
    const good = PRODUCTION_OPERATIONS[0] as OperationDef;
    expect(lintRegistry([good, { ...good }])).toEqual(expect.arrayContaining([expect.stringContaining('duplicate name'), expect.stringContaining('duplicate (method, path)')]));
    expect(lintRegistry([{ ...good, examples: [] }])).toEqual([expect.stringContaining('no example')]);
    expect(lintRegistry([{ ...good, name: 'Bad_name' }])).toEqual([expect.stringContaining('name is not')]);
    expect(lintRegistry([{ ...good, rest: { ...good.rest, method: 'POST' }, mutating: true, audit: 'none' }])).toEqual([expect.stringContaining("audit 'none'")]);
    expect(lintRegistry([{ ...good, mutating: true }])).toEqual(expect.arrayContaining([expect.stringContaining('GET cannot be mutating')]));
    expect(lintRegistry([{ ...good, authz: { ...good.authz, group: 'G07' as never } }])).toEqual([expect.stringContaining('not a group of API-021')]);
    expect(lintRegistry([{ ...good, mcp: { toolName: 'Bad-Tool', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } } }])).toEqual([expect.stringContaining('snake_case')]);
    expect(lintRegistry([{ ...good, rest: { ...good.rest, path: '/x/{id}' } }])).toEqual([expect.stringContaining('{id} is not declared')]);
    // P1a-SI-6 closes with P2: the production registry now holds an example of every API-111 (4) kind
    expect(missingExampleKinds(PRODUCTION_OPERATIONS)).toEqual([]);
  });
});
