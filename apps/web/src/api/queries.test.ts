// OWN-D166: the lists the pickers offer are read to their last page (the server gives 50 at a time when nothing is asked). Synthetic data only.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { readGoals, readGroups, readPeople } from './queries.ts';

const net = vi.hoisted(() => {
  const Real = globalThis.Request;
  const asked: string[] = [];
  vi.stubGlobal('Request', class extends Real { constructor(input: string | URL | Request, init?: RequestInit) { super(typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input, init); } });
  vi.stubGlobal('fetch', (request: Request) => {
    const url = new URL(request.url);
    asked.push(`${url.pathname}${url.search}`);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const from = Number(url.searchParams.get('cursor') ?? 0);
    const data = Array.from({ length: Math.min(limit, 230 - from) }, (_, at) => ({ id: `row_${from + at}` }));
    const hasMore = from + limit < 230;
    return Promise.resolve(new Response(JSON.stringify({ data, page: { limit, hasMore, nextCursor: hasMore ? String(from + limit) : null } }), { headers: { 'content-type': 'application/json' } }));
  });
  return { asked };
});
afterAll(() => { vi.unstubAllGlobals(); });

describe('the lists of the pickers', () => {
  it('OWN-D166-AC-04 [unit] people, goals and groups are read to the last page', async () => {
    for (const read of [readPeople, readGoals, readGroups]) {
      const rows = await read();
      expect(rows).toHaveLength(230);
      expect(rows.at(-1)?.id).toBe('row_229');
    }
    expect(net.asked.slice(0, 2)).toEqual(['/api/v1/people?limit=200', '/api/v1/people?limit=200&cursor=200']);
  });
});
