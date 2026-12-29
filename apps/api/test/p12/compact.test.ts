// P12-AC-06 (MCP-010, MCP-501..512): compact by default, the structuredContent cap, truncation signalled, the tools/list size.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_STRUCTURED_CHARS, capStructured, summaryText } from '../../src/mcp/tools.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness, textOf } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12compact');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('compact output', () => {
  it('P12-AC-06 [mcp] responses are compact by default, structuredContent stays within 40 000 characters with truncation named in meta.truncated, and the serialised tools/list is at most 64 000 characters', async () => {
    const client = await h.connect();
    const compact = await client.callTool({ name: 'list_projects', arguments: { limit: 50 } });
    const full = await client.callTool({ name: 'list_projects', arguments: { limit: 50, compact: false } });
    const size = (result: unknown): number => JSON.stringify((result as { structuredContent: unknown }).structuredContent).length;
    expect(size(compact)).toBeLessThan(size(full));
    for (const row of (compact.structuredContent as { data: Array<Record<string, unknown>> }).data) {
      expect(Object.values(row).some((value) => value === null || (Array.isArray(value) && value.length === 0))).toBe(false);
      expect(row.id && row.version).toBeTruthy(); // MCP-110: id and version stay
    }
    expect(size(compact)).toBeLessThanOrEqual(MAX_STRUCTURED_CHARS);
    expect(textOf(compact).length).toBeLessThanOrEqual(600);

    // a result over the cap loses trailing elements of its largest array and says so (section 3.4 (3))
    const rows = Array.from({ length: 2000 }, (_, index) => ({ id: `r${index}`, version: 1, note: 'n'.repeat(60) }));
    const cut = capStructured({ data: rows, page: { limit: 2000, nextCursor: null, hasMore: false }, tool: { requestId: 'req_x' } });
    expect(cut).not.toBeNull();
    expect(JSON.stringify(cut?.envelope).length).toBeLessThanOrEqual(MAX_STRUCTURED_CHARS);
    expect((cut?.envelope.meta as { truncated: string[] }).truncated).toEqual(['/data']);
    expect((cut?.envelope.page as { hasMore: boolean }).hasMore).toBe(true);
    expect(summaryText('list_projects', cut?.envelope ?? {}, cut ?? undefined)).toMatch(/Showing \d+ of 2000; narrow with/);
    expect(capStructured({ data: [1], tool: { requestId: 'req_x' } })).toBeNull();

    // MCP-507: the list for a plan:write token (simple mode: every registered tool) is at most 64 000 characters
    const { tools } = await client.listTools();
    expect(JSON.stringify(tools).length).toBeLessThanOrEqual(64_000);
    for (const tool of tools) expect(JSON.stringify(tool.outputSchema), tool.name).not.toContain('9007199254740991');
  });
});
