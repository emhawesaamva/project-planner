// R3-POLISH (P14-AC-05, QA-112 d, OWN-D138, OWN-D150): catalogue equality. The operations of the registry, the OpenAPI document, the generated client, the
// MCP tool table with its `tools/list` snapshot and the committed catalogue (`docs/operation-catalogue.json`) say the same thing: the same names, methods,
// paths and groups, and the same tools on the same operations. The catalogue file is the record of what is built; the tables of Part 5 section 3 and of
// Part 6 Appendix A are compared with it by hand when the specification changes (the repository does not hold the specification).
// To record a deliberate change of the catalogue: PP_UPDATE_CATALOGUE=1 npx vitest run --project api apps/api/test/p14
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { TOOL_TABLE } from '../../src/mcp/tool-table.ts';

const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const CATALOGUE = file('../../../../docs/operation-catalogue.json');
const OPENAPI = file('../../openapi/openapi.json');
const CLIENT = file('../../../web/src/api/generated/schema.d.ts');
const TOOLS = file('../p12/tools-list.snapshot.json');

interface Row { name: string; method: string; path: string; group: string }
interface Catalogue { note: string; operations: Row[]; tools: { tool: string; operation: string }[] }
const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const registry: Row[] = PRODUCTION_OPERATIONS.map((operation) => ({ name: operation.name, method: operation.rest.method, path: operation.rest.path, group: operation.authz.group })).sort(byName);
const tools = TOOL_TABLE.map((entry) => ({ tool: entry.tool, operation: entry.operation }));

describe('catalogue equality (P14a)', () => {
  it('P14-AC-05 [api] the registry, the OpenAPI document, the generated client, the MCP tools and the committed catalogue agree: every operation with its name, method, path and group, every tool with its operation; plan.explain and savedViews.* are not registered (OWN-D138)', () => {
    if (process.env.PP_UPDATE_CATALOGUE === '1') {
      const note = 'The operations and MCP tools that are built, as the registry has them (P14-AC-05). Written by apps/api/test/p14/registry.catalogue.test.ts with PP_UPDATE_CATALOGUE=1; a change here is a change of the API surface and belongs in CHANGELOG-API.md and in Part 5 section 3 / Part 6 Appendix A.';
      writeFileSync(CATALOGUE, `${JSON.stringify({ note, operations: registry, tools }, null, 2)}\n`);
    }
    const catalogue = JSON.parse(readFileSync(CATALOGUE, 'utf8')) as Catalogue;

    // 1. the registry is the catalogue, exactly
    expect(registry).toEqual(catalogue.operations);
    expect(new Set(registry.map((row) => row.name)).size, 'names are unique').toBe(registry.length);
    expect(new Set(registry.map((row) => `${row.method} ${row.path}`)).size, 'method and path are unique').toBe(registry.length);
    expect(registry.filter((row) => row.name === 'plan.explain' || row.name.startsWith('savedViews.'))).toEqual([]);

    // 2. the OpenAPI document holds the operations under /api/v1, each at its method and path, and nothing else
    const document = JSON.parse(readFileSync(OPENAPI, 'utf8')) as { paths: Record<string, Record<string, { operationId?: string }>> };
    const documented = Object.entries(document.paths).flatMap(([path, item]) => Object.entries(item).flatMap(([method, operation]) => (typeof operation === 'object' && operation !== null && typeof operation.operationId === 'string' ? [{ name: operation.operationId, method: method.toUpperCase(), path }] : []))).sort(byName);
    const outside = registry.filter((row) => !documented.some((one) => one.name === row.name));
    expect(outside.map((row) => `${row.name} ${row.method} ${row.path}`), 'the operations that are not in the document are the ones outside /api/v1').toEqual(outside.filter((row) => !row.path.startsWith('/') || ['/healthz', '/readyz'].includes(row.path)).map((row) => `${row.name} ${row.method} ${row.path}`));
    expect(documented).toEqual(registry.filter((row) => !outside.includes(row)).map(({ name, method, path }) => ({ name, method, path })));

    // 3. the generated client has exactly the operations of the document
    const client = readFileSync(CLIENT, 'utf8');
    const from = client.indexOf('export interface operations {');
    expect(from).toBeGreaterThan(-1);
    const inClient = [...client.slice(from).matchAll(/^ {4}"?([A-Za-z][A-Za-z0-9.]*)"?: \{$/gm)].map((match) => match[1] as string).sort();
    expect(inClient).toEqual(documented.map((one) => one.name).sort());

    // 4. the MCP tools: the table is the catalogue, each tool is bound to a registered operation, and the snapshot of `tools/list` has the same tools in the same order
    expect(tools).toEqual(catalogue.tools);
    expect(tools.filter((entry) => !registry.some((row) => row.name === entry.operation))).toEqual([]);
    expect(new Set(tools.map((entry) => entry.tool)).size).toBe(tools.length);
    // the binding of the registry itself names the same tools (MCP-601: a tool is declared nowhere else)
    expect(PRODUCTION_OPERATIONS.flatMap((operation) => (operation.mcp ? [{ tool: operation.mcp.toolName, operation: operation.name }] : [])).sort((a, b) => (a.tool < b.tool ? -1 : 1))).toEqual([...tools].sort((a, b) => (a.tool < b.tool ? -1 : 1)));
    const listed = (JSON.parse(readFileSync(TOOLS, 'utf8')) as { name: string }[]).map((tool) => tool.name);
    expect(listed).toEqual(tools.map((entry) => entry.tool));
    expect(JSON.stringify(JSON.parse(readFileSync(TOOLS, 'utf8'))).length, 'the tools list within 64,000 characters (MCP-507)').toBeLessThanOrEqual(64_000);
  });
});
