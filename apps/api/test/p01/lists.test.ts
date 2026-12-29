import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { compactRow, encodeCursor } from '../../src/http/list.ts';
import { createServices } from '../../src/services/create-services.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

type Row = { id: string; version: number; title: string; count?: number; note?: string | null; children?: unknown[]; createdAt?: string };

describe('the list grammar', () => {
  it('P01-AC-08 [api] limit, cursor, sort, filters, fields, expand, compact, 1-200 limit and 50 default work on a test list', async () => {
    const db = await migratedTestDb(await createTestDb('list'));
    const clock = fixedClock(new Date('2026-12-04T15:04:05.123Z'));
    const { app, close } = await buildTestApp({ db, operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities, clock });
    const services = createServices({ db, clock, config: { nodeEnv: 'test' }, entities: testEntities });
    const ctx = { access: { userId: 'usr_owner', role: 'owner' as const, tokenId: null, scopes: new Set<never>(), includeRestricted: true, restrictedProjectIds: 'all' as const, channel: 'system' as const }, actor: { userId: 'usr_owner', tokenId: null, name: 'Owner', tool: null }, channel: 'system' as const, requestId: 'req_seed00001' };
    const get = (query: string) => app.inject({ method: 'GET', url: `/api/v1/test/items${query}`, headers: AS_OWNER });
    const rows = async (query: string): Promise<Row[]> => {
      const response = await get(query);
      expect(response.statusCode, `${query} -> ${response.body}`).toBe(200);
      return response.json().data as Row[];
    };
    try {
      const titles = Array.from({ length: 120 }, (_, i) => `item-${String(i).padStart(3, '0')}`);
      const seeded = await services.changes.apply(ctx, { operations: titles.map((title, i) => ({ op: 'create', entity: 'testItems', data: { title, ...(i < 10 ? { count: i } : {}), ...(i === 0 ? { note: 'n' } : {}) } })) });
      const firstId = seeded.entities[0]?.entityId as string;

      // default 50, then pages by cursor: 50, 50, 20, every item once, in order
      const page1 = await get('');
      expect(page1.json().page).toMatchObject({ limit: 50, hasMore: true, nextCursor: expect.any(String) });
      expect(page1.json().page.total).toBeUndefined();
      const seen: string[] = [];
      let cursor: string | null = null;
      const sizes: number[] = [];
      do {
        const response = await get(cursor ? `?cursor=${cursor}` : '');
        const body = response.json() as { data: Row[]; page: { nextCursor: string | null; hasMore: boolean } };
        sizes.push(body.data.length);
        seen.push(...body.data.map((row) => row.title));
        expect(body.page.hasMore).toBe(body.page.nextCursor !== null);
        cursor = body.page.nextCursor;
      } while (cursor);
      expect(sizes).toEqual([50, 50, 20]);
      expect(seen).toEqual(titles);

      // limit bounds
      expect((await rows('?limit=200')).length).toBe(120);
      expect((await rows('?limit=1')).length).toBe(1);
      for (const [value, code] of [['0', 'too_small'], ['201', 'too_big'], ['abc', 'invalid_type'], ['1.5', 'invalid_type']] as const) {
        const bad = await get(`?limit=${value}`);
        expect(bad.statusCode, value).toBe(422);
        expect(bad.json().errors[0]).toMatchObject({ source: 'query', path: 'limit', code });
      }

      // sort: descending, multiple keys, unknown field, the implicit id tiebreak
      expect((await rows('?sort=-title&limit=3')).map((r) => r.title)).toEqual(['item-119', 'item-118', 'item-117']);
      const unknownSort = await get('?sort=nope');
      expect(unknownSort.json().errors[0]).toMatchObject({ path: 'sort', code: 'unknown_sort_field' });
      await services.changes.apply(ctx, { operations: ['dup', 'dup', 'dup'].map((title) => ({ op: 'create', entity: 'testItems', data: { title } })) });
      const dups = await rows('?title=dup&sort=title');
      expect(dups.map((r) => r.id)).toEqual([...dups.map((r) => r.id)].sort());
      const sortedDesc = await rows('?sort=-createdAt,title&limit=200');
      expect(sortedDesc.length).toBe(123);
      // paging with mixed directions neither repeats nor skips
      const mixed: string[] = [];
      let c: string | null = null;
      do {
        const body = (await get(`?sort=-version,-title&limit=40${c ? `&cursor=${c}` : ''}`)).json() as { data: Row[]; page: { nextCursor: string | null } };
        mixed.push(...body.data.map((r) => r.id));
        c = body.page.nextCursor;
      } while (c);
      expect(new Set(mixed).size).toBe(123);
      expect(mixed.length).toBe(123);

      // filters: any-of, repeated = comma list, ranges, null, unknown, too many, bad values
      expect((await rows('?title=item-001,item-002')).map((r) => r.title)).toEqual(['item-001', 'item-002']);
      expect((await rows('?title=item-001&title=item-002')).map((r) => r.title)).toEqual(['item-001', 'item-002']);
      expect((await rows('?count.gte=3&count.lte=5')).map((r) => r.count)).toEqual([3, 4, 5]);
      expect((await rows('?count.gt=7')).map((r) => r.count)).toEqual([8, 9]);
      expect((await rows('?count.null=true&limit=200')).length).toBe(113);
      expect((await rows('?note.null=false')).map((r) => r.title)).toEqual(['item-000']);
      expect((await rows('?createdAt.gte=2026-12-04&limit=1')).length).toBe(1);
      expect((await rows('?createdAt.gt=2026-12-05')).length).toBe(0);
      expect((await get('?colour=red')).json().errors[0]).toMatchObject({ source: 'query', path: 'colour', code: 'unknown_filter' });
      expect((await get('?title.gte=a')).json().errors[0].code).toBe('unknown_filter');
      expect((await get('?count.gte=abc')).json().errors[0]).toMatchObject({ path: 'count.gte', code: 'invalid_type' });
      expect((await get(`?title=${Array.from({ length: 51 }, (_, i) => `t${i}`).join(',')}`)).json().errors[0]).toMatchObject({ path: 'title', code: 'too_big' });

      // q: case- and diacritic-insensitive substring
      await services.changes.apply(ctx, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'Café Noir' } }] });
      expect((await rows('?q=cafe')).map((r) => r.title)).toEqual(['Café Noir']);
      expect((await rows('?q=CAFÉ%20n')).map((r) => r.title)).toEqual(['Café Noir']);
      expect((await rows('?q=ITEM-01&limit=200')).length).toBe(10);

      // fields: id and version always, unknown name is 422 unknown_field
      const sparse = await rows('?fields=title&limit=2');
      expect(Object.keys(sparse[0] as object).sort()).toEqual(['id', 'title', 'version']);
      expect((await get('?fields=nope')).json().errors[0]).toMatchObject({ path: 'fields', code: 'unknown_field' });

      // compact: empty members and timestamps go, id and version stay
      const compact = await rows('?compact=true&limit=1');
      expect(Object.keys(compact[0] as object).sort()).toEqual(['id', 'title', 'version']);
      const withNote = await rows(`?compact=true&title=item-000`);
      expect(withNote[0]).toMatchObject({ id: firstId, count: 0, note: 'n' });
      const truncated: string[] = [];
      const cut = compactRow({ id: 'x', version: 1, note: 'a'.repeat(600), tags: [], flag: null }, ['note'], '/data/0', truncated);
      expect(cut.note).toBe(`${'a'.repeat(500)}…`);
      expect(cut).not.toHaveProperty('tags');
      expect(truncated).toEqual(['/data/0/note']);

      // expand: embeds children, limit capped at 50 with expand, unknown expansion is 422
      await app.inject({ method: 'POST', url: `/api/v1/test/items/${firstId}/children`, headers: AS_OWNER, payload: { title: 'kid' } });
      const expanded = await rows('?expand=children&title=item-000');
      expect(expanded[0]?.children).toEqual([expect.objectContaining({ title: 'kid' })]);
      expect((await rows('?expand=children')).length).toBe(50);
      expect((await get('?expand=children&limit=51')).json().errors[0]).toMatchObject({ path: 'limit', code: 'too_big' });
      expect((await get('?expand=nope')).json().errors[0]).toMatchObject({ path: 'expand', code: 'invalid_value' });

      // count=true: page.total after filtering
      expect((await get('?count=true&title=dup')).json().page).toMatchObject({ total: 3, hasMore: false, nextCursor: null });
      expect((await get('?count=true&limit=2')).json().page.total).toBe(124);

      // cursors: bound to operation, sort and filters; malformed and feed cursors are invalid_cursor
      const next = (await get('?limit=2')).json().page.nextCursor as string;
      for (const query of [`?cursor=${next}&limit=2&sort=-title`, `?cursor=${next}&title=dup`, '?cursor=@@@', `?cursor=${Buffer.from('{"k":"feed","seq":1,"v":1}').toString('base64url')}`, `?cursor=${encodeCursor({ operation: 'other.op', sortKey: 'title,id', filterKey: '', after: ['a', 'b'] })}`]) {
        const bad = await get(query);
        expect(bad.statusCode, query).toBe(422);
        expect(bad.json().code, query).toBe('invalid_cursor');
      }
      expect((await get(`?cursor=${next}&limit=2`)).statusCode).toBe(200);

      // stable under concurrent writes: a row inserted before the cursor never appears later, one after appears once
      const first = (await get('?limit=60')).json() as { data: Row[]; page: { nextCursor: string } };
      await services.changes.apply(ctx, { operations: [{ op: 'create', entity: 'testItems', data: { title: 'aaa-early' } }, { op: 'create', entity: 'testItems', data: { title: 'zzz-late' } }] });
      const rest: Row[] = [];
      let cur: string | null = first.page.nextCursor;
      do {
        const body = (await get(`?limit=60&cursor=${cur}`)).json() as { data: Row[]; page: { nextCursor: string | null } };
        rest.push(...body.data);
        cur = body.page.nextCursor;
      } while (cur);
      const all = [...first.data, ...rest].map((r) => r.id);
      expect(new Set(all).size).toBe(all.length);
      expect(rest.some((r) => r.title === 'aaa-early')).toBe(false);
      expect(rest.filter((r) => r.title === 'zzz-late')).toHaveLength(1);
    } finally {
      await close();
    }
  });
});
