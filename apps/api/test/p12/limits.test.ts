// P12-AC-07 (MCP-051, MCP-052, MCP-404, MCP-605, SEC-213), the legs Release 1 has: 51 operations, a 21 000-character text, the 257 KiB
// body, the kill switch, a token that stops matching and, from P12c, PP_MCP_READONLY (writers hidden, a forced call is `read_only_mode`).
// The per-class rate limit is carried to R4-SECURITY.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness, textOf } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
let off: Harness;
let readonly: Harness;
beforeAll(async () => {
  h = await startHarness('p12limits');
  off = await startHarness('p12off', { PP_MCP_ENABLED: 'false' });
  readonly = await startHarness('p12readonly', { PP_MCP_READONLY: 'true' });
});
afterAll(async () => {
  await h.close();
  await off.close();
  await readonly.close();
  await dropTestDbs();
});

describe('limits', () => {
  it('P12-AC-07 [mcp] 51 operations are refused, a 21 000-character text is rejected, a body over 256 KiB is 413 payload_too_large, PP_MCP_ENABLED=false is 503 mcp_disabled, and a bearer value that no longer matches is 401 on the next call, and PP_MCP_READONLY=true hides the 23 writers and answers a forced writer call read_only_mode while reads still answer', async () => {
    const client = await h.connect();
    const update = (data: Record<string, unknown>) => ({ op: 'update', entity: 'projects', id: 'alpha-upgrade', expectedVersion: 4, data });
    const many = await client.callTool({ name: 'preview_changes', arguments: { operations: Array.from({ length: 51 }, () => update({ summary: 'x' })) } });
    expect(many.isError, textOf(many)).toBe(true);
    expect(many.structuredContent).toMatchObject({ code: 'limits_exceeded', limit: 50, used: 51 });
    expect(textOf(many)).toMatch(/^ERROR limits_exceeded \(422\)/);
    const long = await client.callTool({ name: 'preview_changes', arguments: { operations: [update({ summary: 'y'.repeat(21_000) })] } });
    expect(long.isError).toBe(true);
    expect((long.structuredContent as { code: string }).code).toBe('validation');

    const big = await h.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'z'.repeat(257 * 1024) }) });
    expect([big.statusCode, big.json().code]).toEqual([413, 'payload_too_large']);

    const disabled = await off.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${off.token}`, 'content-type': 'application/json' }, payload: '{}' });
    expect([disabled.statusCode, disabled.json().code, disabled.headers['retry-after']]).toEqual([503, 'mcp_disabled', '300']);
    expect((await off.app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);

    // the token is compared on every request (MCP-031): a value that does not match is 401 on the very next call
    await expect(h.connect('auto', `${h.token}x`)).rejects.toThrow();

    // SEC-213: read-only mode lists the 24 readers only; a writer called anyway is a tool error `read_only_mode`, nothing is written, reads answer
    const ro = await readonly.connect();
    const listed = (await ro.listTools()).tools;
    expect(listed).toHaveLength(23);
    expect(listed.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    const before = await readonly.db.collection('projects').countDocuments();
    const forced = await ro.callTool({ name: 'create_project', arguments: { key: 'forced-write', title: 'Forced', reason: 'Owner asked for this on 2026-12-05' } });
    expect(forced.isError, textOf(forced)).toBe(true);
    expect(forced.structuredContent).toMatchObject({ code: 'read_only_mode' });
    expect(textOf(forced)).toMatch(/^ERROR read_only_mode/);
    expect(await readonly.db.collection('projects').countDocuments()).toBe(before);
    expect((await ro.callTool({ name: 'plan_summary', arguments: {} })).isError ?? false).toBe(false);
    expect((await ro.callTool({ name: 'preview_changes', arguments: { operations: [{ op: 'update', entity: 'projects', id: 'alpha-upgrade', expectedVersion: 4, data: { summary: 'x' } }] } })).isError ?? false).toBe(false);
  });
});
