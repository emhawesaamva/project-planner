// A tool input schema must use JSON Schema types only (Claude clients reject any other, such as `plandate`): every MCP tool schema and
// every parameter schema of openapi.json, walked node by node; and a range call (`date.gte` / `date.lte`) through `list_milestones`.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

/** Every `type` found on any nested node that is not a JSON Schema type. */
function badTypes(node: unknown, path = ''): string[] {
  if (Array.isArray(node)) return node.flatMap((item, index) => badTypes(item, `${path}/${index}`));
  if (node === null || typeof node !== 'object') return [];
  const out: string[] = [];
  const record = node as Record<string, unknown>;
  const type = record.type;
  const names = typeof type === 'string' ? [type] : Array.isArray(type) && type.every((t) => typeof t === 'string') ? (type as string[]) : [];
  for (const name of names) if (!JSON_SCHEMA_TYPES.has(name)) out.push(`${path}: ${name}`);
  for (const [key, value] of Object.entries(record)) out.push(...badTypes(value, `${path}/${key}`));
  return out;
}

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12schematypes');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('JSON Schema types', () => {
  it('every MCP tool input and output schema uses only JSON Schema types, and list_milestones has date and its four range suffixes as strings', async () => {
    const client = await h.connect();
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(badTypes(tool.inputSchema), `${tool.name} input`).toEqual([]);
      expect(badTypes(tool.outputSchema ?? {}), `${tool.name} output`).toEqual([]);
    }
    const properties = (tools.find((tool) => tool.name === 'list_milestones')?.inputSchema as { properties: Record<string, { type?: string }> }).properties;
    for (const name of ['date', 'date.gt', 'date.gte', 'date.lt', 'date.lte']) expect(properties[name]?.type, name).toBe('string');
  });

  it('every openapi.json parameter schema uses only JSON Schema types', () => {
    const document = JSON.parse(readFileSync(new URL('../../openapi/openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, { parameters?: unknown[] }>>; components?: { parameters?: Record<string, unknown> } };
    const found: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(item)) found.push(...badTypes(operation.parameters ?? [], `${method} ${path}`));
    }
    found.push(...badTypes(document.components?.parameters ?? {}, 'components.parameters'));
    expect(found).toEqual([]);
  });

  it('list_milestones takes a date range (date.gte and date.lte) through the MCP tool', async () => {
    const client = await h.connect();
    const call = async (args: Record<string, unknown>): Promise<{ data: { date: string | null }[] }> => {
      const result = await client.callTool({ name: 'list_milestones', arguments: args });
      expect(result.isError ?? false).toBe(false);
      return result.structuredContent as { data: { date: string | null }[] };
    };
    const all = await call({});
    const dated = all.data.map((m) => m.date).filter((d): d is string => d !== null).sort();
    expect(dated.length).toBeGreaterThan(2);
    const from = dated[1] as string;
    const to = dated[dated.length - 2] as string;
    const ranged = await call({ 'date.gte': from, 'date.lte': to });
    expect(ranged.data.length).toBeGreaterThan(0);
    expect(ranged.data.length).toBeLessThan(all.data.length);
    for (const row of ranged.data) {
      expect((row.date as string) >= from).toBe(true);
      expect((row.date as string) <= to).toBe(true);
    }
  });
});
