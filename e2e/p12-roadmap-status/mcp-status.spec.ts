// R1-SCREENS (R1.28): P12-AC-17 in Release 1: the Roadmap reflects a status update an agent made over MCP. The owner's acceptance of a proposal in `/inbox`
// is the Entry clause (R4-PROPOSALS: Release 1 has no Inbox, REL-044). The call is a JSON-RPC `tools/call` to `/mcp` with the run's bearer token (stateless
// transport, MCP-021); the page is the browser of the owner.
import { test, expect, read, visit } from '../support/screens.ts';

interface Milestone { id: string; version: number; number: number; name: string; status: string; date: string | null; kind: string }

test.describe('an MCP status update on the Roadmap', () => {
  test('P12-AC-17 [e2e] a milestone Alpha Upgrade has open is marked done through the MCP tool update_milestone_status (a status write needs no reason) and the Roadmap, reloaded, draws it done; the change set is on channel mcp', async ({ page, site, request, bearer }) => {
    const milestones = await read<Milestone[]>(request, site, bearer, '/projects/alpha-upgrade/milestones');
    const target = milestones.find((m) => m.kind === 'milestone' && m.number === 1 && m.date !== null) as Milestone;
    expect(target.status).not.toBe('done');
    await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
    await expect(page.getByTestId(`roadmap-milestone-${target.id}`)).toHaveAttribute('data-state', 'open');

    const response = await request.post(`${site.api.baseUrl}/mcp`, {
      headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_milestone_status', arguments: { milestoneId: target.id, expectedVersion: target.version, status: 'done' } } },
    });
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { result?: { isError?: boolean; content?: { type: string; text?: string }[] }; error?: unknown };
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(body.result?.isError ?? false, JSON.stringify(body.result)).toBe(false);

    // the API holds the update, on the MCP channel
    const after = await read<Milestone>(request, site, bearer, `/milestones/${target.id}`);
    expect(after.status).toBe('done');
    const changes = await read<{ channel: string; reason: string }[]>(request, site, bearer, '/changes?channel=mcp');
    expect(changes.some((change) => change.channel === 'mcp' && change.reason.includes('done'))).toBe(true);

    // the Roadmap draws it done once the page reads again
    await page.reload();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.getByTestId(`roadmap-milestone-${target.id}`)).toHaveAttribute('data-state', 'done');
  });
});
