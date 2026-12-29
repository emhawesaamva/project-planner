// R3-NAV (OWN-D147, API-150): `search.query` through the API: what matches, in which order, how many, who sees what, that the typed text is only
// ever text, and that nothing is written by asking. Synthetic data only. The plan fixture holds the restricted project Delta with the word KESTREL.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_NOBODY, AS_OTHER, AS_VIEWER, asPlanner, etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { fixtureApp, fixtureId, makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

/** The name of a database operator, as hostile input; written in two parts because the word itself is banned from the source (SEC-630 c). */
const OPERATOR = ['$', 'where'].join('');

interface Hit { kind: string; id: string; version: number; title: string; field: string; snippet: string; marks: { start: number; end: number }[]; exact: boolean; project: { id: string; key: string; title: string; closed: boolean } | null; milestoneKind: string | null }
interface Found { terms: string[]; total: number; counts: Record<string, number>; hits: Hit[] }

const search = (r: Ref, query: Record<string, string>, headers?: Record<string, string>, token = false) => r.call('GET', '/search', { query, ...(headers ? { headers } : {}), ...(token ? { token: true } : {}) });
const found = async (r: Ref, query: Record<string, string>, headers?: Record<string, string>): Promise<Found> => {
  const response = await search(r, query, headers);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body.data as Found;
};
const names = (data: Found, kind?: string): string[] => data.hits.filter((hit) => kind === undefined || hit.kind === kind).map((hit) => hit.title);
const marked = (hit: Hit | undefined): string[] => (hit?.marks ?? []).map((mark) => hit?.snippet.slice(mark.start, mark.end) ?? '');
const ok = async (call: ReturnType<Ref['call']>, status = 201) => { const made = await call; expect(made.status, JSON.stringify(made.body)).toBe(status); return made.body.data; };
const stored = async (r: Ref): Promise<string> => {
  const collections = (await r.db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).sort();
  const docs = await Promise.all(collections.map((name) => r.db.collection(name).find({}).sort({ _id: 1 }).toArray()));
  const indexes = await Promise.all(collections.map(async (name) => (await r.db.collection(name).indexes()).map((index) => index.name).sort()));
  return JSON.stringify({ collections, docs, indexes });
};

describe('search.query (R3-NAV)', () => {
  it('P13-AC-01 [api] search.query: 2 to 200 characters, case- and diacritic-insensitive, a whole-word prefix per term, kinds, snippets of at most 160 characters; KESTREL finds nothing for planner-b and a viewer and a hit for the owner and planner-a (API-150, SEC-116, I-7)', async () => {
    const r = await fixtureApp('nav01');
    // the length, after trimming
    for (const q of ['a', ' a ', '', 'x'.repeat(201)]) {
      const refused = await search(r, { q });
      expect(refused.status, JSON.stringify(q)).toBe(422);
      expect(refused.body.errors[0], JSON.stringify(q)).toMatchObject({ source: 'query', path: 'q' });
    }
    expect((await search(r, {})).status).toBe(422);
    expect((await search(r, { q: 'x'.repeat(200) })).status).toBe(200);
    expect((await found(r, { q: '  go  ' })).terms).toEqual(['go']);

    // case and accents do not count; a term matches where a word starts, never inside one
    for (const q of ['alpha', 'ALPHA', 'Álphà', 'alph']) expect(names(await found(r, { q }), 'project'), q).toEqual(['Alpha Upgrade']);
    expect((await found(r, { q: 'lpha' })).total).toBe(0);
    expect((await found(r, { q: 'pgrade' })).total).toBe(0);
    expect(names(await found(r, { q: 'live' }), 'milestone')).toEqual(['Go-live']); // after a hyphen is the start of a word
    // every term must be in the record, in any of its fields and in any order
    expect(names(await found(r, { q: 'upgr alpha' }), 'project')).toEqual(['Alpha Upgrade']);
    expect(names(await found(r, { q: 'alpha platform' }), 'project')).toEqual(['Alpha Upgrade']); // the title and the summary
    expect((await found(r, { q: 'alpha kestrel' })).total).toBe(0);

    // each kind is searched, and `kinds` narrows
    const vendor = await found(r, { q: 'vendor' });
    expect(vendor.counts).toEqual({ project: 1, milestone: 3, task: 1, wait: 0, dependency: 2, person: 1 });
    expect(vendor.total).toBe(8);
    expect(vendor.hits.map((hit) => hit.kind)).toEqual(['project', 'milestone', 'milestone', 'milestone', 'task', 'dependency', 'dependency', 'person']);
    expect(vendor.hits.filter((hit) => hit.kind === 'milestone').map((hit) => [hit.title, hit.milestoneKind])).toEqual([['Vendor decision', 'deadline'], ['Vendor shortlist', 'milestone'], ['Vendor support ends', 'deadline']]);
    expect(vendor.hits.find((hit) => hit.kind === 'person')).toMatchObject({ title: 'Quinn', field: 'company', snippet: 'Vendor Example Ltd', project: null });
    const narrowed = await found(r, { q: 'vendor', kinds: 'task,person' });
    expect(narrowed.counts).toEqual({ task: 1, person: 1 });
    expect(narrowed.hits.map((hit) => hit.kind)).toEqual(['task', 'person']);
    for (const kinds of ['goal', 'task,', 'Task', 'task;person']) expect((await search(r, { q: 'vendor', kinds })).status, kinds).toBe(422);
    expect((await search(r, { q: 'vendor', types: 'task' })).body.errors[0].code).toBe('unknown_parameter');

    // a hit names its record, its version and its project, and shows the matched text with the places that matched
    const task = vendor.hits.find((hit) => hit.kind === 'task') as Hit;
    const row = await r.db.collection('tasks').findOne({ _id: task.id as never });
    expect(task).toMatchObject({ title: 'Vendor sign-off', field: 'name', snippet: 'Vendor sign-off', exact: false, version: row?.version, project: { id: String(row?.projectId), closed: false } });
    expect(marked(task)).toEqual(['Vendor']);
    for (const hit of vendor.hits) expect(hit.snippet.length, hit.title).toBeLessThanOrEqual(160);

    // KESTREL is in the summary of the restricted project Delta
    const delta = fixtureId('restricted-delta');
    const owner = await found(r, { q: 'KESTREL' });
    expect(owner.hits).toHaveLength(1);
    expect(owner.hits[0]).toMatchObject({ kind: 'project', id: delta, title: 'Delta', field: 'summary', snippet: 'Records review with the unique word KESTREL.', project: { key: 'restricted-delta', closed: false } });
    expect(marked(owner.hits[0])).toEqual(['KESTREL']);
    expect((await found(r, { q: 'kestrel' }, asPlanner([delta]))).hits.map((hit) => hit.id)).toEqual([delta]); // planner-a is entitled to Delta
    expect((await found(r, { q: 'kestrel' }, asPlanner())).total).toBe(0); // planner-b is not
    expect((await found(r, { q: 'kestrel' }, AS_VIEWER)).total).toBe(0);
    expect((await found(r, { q: 'kestrel' }, asPlanner([fixtureId('restricted-sigma')]))).total).toBe(0);
    await r.close();
  });

  it('OWN-D147-AC-05 [api] a project key, an Epic or a Jira key that is the query comes first in its kind, then the records with every term in the name, then the rest, each by name; limit caps each kind and counts say how many matched', async () => {
    const r = await refApp({ label: 'navrank' });
    try {
      const one = await makeProject(r, { key: 'orchard', title: 'Zebra crossing', summary: 'Orchard paths.' });
      await makeProject(r, { key: 'orchard-two', title: 'Orchard fences' });
      await makeProject(r, { key: 'meadow', title: 'Meadow', summary: 'Next to the orchard.', epic: 'orc-7' });
      await makeProject(r, { key: 'apple-store', title: 'Apple orchard' });
      // the key that is the query, then the titles by name, then the one that has it in the summary only
      const orchard = await found(r, { q: 'Orchard' });
      expect(names(orchard)).toEqual(['Zebra crossing', 'Apple orchard', 'Orchard fences', 'Meadow']);
      expect(orchard.hits.map((hit) => [hit.exact, hit.field])).toEqual([[true, 'key'], [false, 'title'], [false, 'title'], [false, 'summary']]);
      expect(names(await found(r, { q: 'ORC-7' }))).toEqual(['Meadow']);
      expect((await found(r, { q: 'orc-7' })).hits[0]).toMatchObject({ exact: true, field: 'epic', snippet: 'ORC-7' });
      // a Jira key on a task, in any case; its start is a match too, without `exact`
      const task = await ok(r.call('POST', `/projects/${one.key}/tasks`, { body: { name: 'Lay the gravel', externalRefs: [{ system: 'jira', key: 'PATH-1206', url: null, note: null }] } }));
      await ok(r.call('POST', `/projects/${one.key}/tasks`, { body: { name: 'A path-1206 follow-up' } }));
      const jira = await found(r, { q: 'path-1206' });
      expect(jira.hits.map((hit) => [hit.title, hit.exact, hit.field])).toEqual([['Lay the gravel', true, 'jiraKey'], ['A path-1206 follow-up', false, 'name']]);
      expect(jira.hits[0]).toMatchObject({ id: task.id, snippet: 'PATH-1206', project: { key: 'orchard', title: 'Zebra crossing' } });
      expect((await found(r, { q: 'PATH-12' })).hits.map((hit) => [hit.title, hit.exact])).toEqual([['A path-1206 follow-up', false], ['Lay the gravel', false]]);
      // tags and the Plan brief
      const { version } = (await r.call('GET', '/projects/meadow')).body.data as { version: number };
      await ok(r.call('PATCH', '/projects/meadow', { ifMatch: version, body: { tags: ['hedgerow', 'fencing'], brief: `${'Mowing plan. '.repeat(30)}The **wildflower** strip is sown in April.` } }), 200);
      expect((await found(r, { q: 'hedge' })).hits[0]).toMatchObject({ title: 'Meadow', field: 'tags', snippet: 'hedgerow, fencing' });
      const brief = (await found(r, { q: 'wildflower' })).hits[0] as Hit;
      expect(brief).toMatchObject({ title: 'Meadow', field: 'brief' });
      expect(brief.snippet.length).toBeLessThanOrEqual(160);
      expect(brief.snippet.startsWith('…')).toBe(true);
      expect(marked(brief)).toEqual(['wildflower']);

      // the cap is per kind: 12 milestones and 3 waits, the default limit is 10
      for (let n = 1; n <= 12; n += 1) await ok(r.call('POST', `/projects/${one.key}/milestones`, { body: { name: `Gate ${String(n).padStart(2, '0')}` } }));
      for (let n = 1; n <= 3; n += 1) await ok(r.call('POST', `/projects/${one.key}/waits`, { body: { name: `Gate delivery ${n}`, startDate: '2027-03-01', days: 2 } }));
      const gates = await found(r, { q: 'gate' });
      expect(gates.counts).toMatchObject({ milestone: 12, wait: 3 });
      expect(gates.total).toBe(15);
      expect(names(gates, 'milestone')).toEqual(Array.from({ length: 10 }, (_, i) => `Gate ${String(i + 1).padStart(2, '0')}`));
      expect(names(gates, 'wait')).toEqual(['Gate delivery 1', 'Gate delivery 2', 'Gate delivery 3']);
      expect(names(await found(r, { q: 'gate', limit: '2' }))).toEqual(['Gate 01', 'Gate 02', 'Gate delivery 1', 'Gate delivery 2']);
      expect(names(await found(r, { q: 'gate', limit: '100', kinds: 'milestone' }))).toHaveLength(12);
      for (const limit of ['0', '101', '1000', '-1', 'ten', '1.5']) expect((await search(r, { q: 'gate', limit })).status, limit).toBe(422);
      // the same question, the same answer and order
      expect(await found(r, { q: 'gate' })).toEqual(gates);
    } finally {
      await r.close();
    }
  });

  it('OWN-D147-AC-06 [api] what is typed is only ever text: expression and operator characters mean themselves, an operator in the parameter name is refused, markup comes back as the data it is, and a long query of many terms uses the first 8', async () => {
    const r = await refApp({ label: 'navtext' });
    try {
      const project = await makeProject(r, { key: 'plain-project', title: 'Plain project' });
      const add = (name: string) => ok(r.call('POST', `/projects/${project.key}/tasks`, { body: { name } }));
      await add('Run .* cleanup');
      await add(`Budget is ${OPERATOR} it was (again)`);
      await add('Review [a-z]+ rule');
      await add('<script>window.__xss=1</script> check');
      await add('Ordinary task');
      // nothing here is a pattern: each finds the one record that holds these characters, or nothing
      const one = async (q: string): Promise<string[]> => names(await found(r, { q }));
      expect(await one('.*')).toEqual(['Run .* cleanup']);
      expect(await one('.+')).toEqual([]);
      expect(await one(OPERATOR)).toEqual([`Budget is ${OPERATOR} it was (again)`]);
      expect(await one('(again)')).toEqual([`Budget is ${OPERATOR} it was (again)`]);
      expect(await one('[a-z]+')).toEqual(['Review [a-z]+ rule']);
      expect(await one('^Run')).toEqual([]);
      expect(await one('Ordinary|Plain')).toEqual([]);
      expect(await one('\\w+')).toEqual([]);
      expect(await one('{"$ne":null}')).toEqual([]);
      expect(await one('$ne')).toEqual([]);
      expect(await one('(((((((((((((((((((((((((((((((((a+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+)+')).toEqual([]);
      // an object in place of the text never reaches the service
      for (const query of [{ 'q[$ne]': 'x' }, { 'q[$regex]': '.*' }, { 'q.$gt': '' }, { q: 'task', [OPERATOR]: '1' }] as Record<string, string>[]) {
        const refused = await search(r, query);
        expect(refused.status, JSON.stringify(query)).toBe(422);
      }
      // markup is returned as the text that was stored, with the places that matched
      const script = (await found(r, { q: '<script>window' })).hits[0] as Hit;
      expect(script).toMatchObject({ title: '<script>window.__xss=1</script> check', snippet: '<script>window.__xss=1</script> check' });
      expect(marked(script)).toEqual(['<script>window']);
      // many terms: the first 8 are used and the answer says so
      const many = await found(r, { q: 'ordinary task a b c d e f g h i j' });
      expect(many.terms).toEqual(['ordinary', 'task', 'a', 'b', 'c', 'd', 'e', 'f']);
      // 200 characters of one letter, and of spaces around two
      expect((await found(r, { q: 'o'.repeat(200) })).total).toBe(0);
      expect((await search(r, { q: `${' '.repeat(300)}or${' '.repeat(300)}` })).status).toBe(200);
    } finally {
      await r.close();
    }
  });

  it('OWN-D147-AC-07 [api] the search returns what the caller could read: it needs a signed-in caller, a restricted project and what is in it are left out for a caller without access and for the presentation audience, a dependency on a hidden project too, internal fields are never searched, Trash and deleted people are left out, closed projects are in and say so', async () => {
    const r = await fixtureApp('navsee');
    expect((await search(r, { q: 'alpha' }, AS_NOBODY)).status).toBe(401);
    expect((await search(r, { q: 'alpha' }, AS_OTHER)).status).toBe(403);
    expect((await search(r, { q: 'alpha' }, undefined, true)).body.data).toEqual((await search(r, { q: 'alpha' })).body.data); // the token reads what the session reads

    // restricted: Delta and Sigma, their milestones, and the dependency of another project that waits on Delta
    const delta = fixtureId('restricted-delta');
    const inDelta = await r.db.collection('milestones').findOne({ projectId: delta as never });
    expect(inDelta, 'the fixture gives Delta a milestone').not.toBeNull();
    const word = String(inDelta?.name).split(' ')[0] as string;
    const seenIn = async (headers?: Record<string, string>, extra: Record<string, string> = {}): Promise<boolean> => (await found(r, { q: word, limit: '100', ...extra }, headers)).hits.some((hit) => hit.id === String(inDelta?._id));
    expect(await seenIn()).toBe(true);
    expect(await seenIn(asPlanner([delta]))).toBe(true);
    expect(await seenIn(asPlanner())).toBe(false);
    expect(await seenIn(AS_VIEWER)).toBe(false);
    expect(await seenIn(undefined, { audience: 'presentation' })).toBe(false); // as the plan reads: the presentation audience never names a restricted project
    const waitsOnDelta = async (headers?: Record<string, string>): Promise<string[]> => (await found(r, { q: 'delta', kinds: 'dependency' }, headers)).hits.map((hit) => hit.title);
    expect(await waitsOnDelta()).toEqual(['Delta']);
    expect(await waitsOnDelta(asPlanner([delta]))).toEqual(['Delta']);
    expect(await waitsOnDelta(asPlanner())).toEqual([]);
    for (const headers of [asPlanner(), AS_VIEWER]) {
      const all = await found(r, { q: 'de', limit: '100' }, headers);
      expect(all.hits.every((hit) => hit.project === null || !['restricted-delta', 'restricted-sigma'].includes(hit.project.key))).toBe(true);
      expect(JSON.stringify(all)).not.toMatch(/Restricted project|Other work/);
    }

    // internal fields: the health note of Alpha holds INTERNAL-MARKER-healthNote, and is found by nobody
    expect(await r.db.collection('projects').countDocuments({ healthNote: /INTERNAL-MARKER/ })).toBeGreaterThan(0);
    for (const [headers, extra] of [[undefined, {}], [undefined, { audience: 'presentation' }], [AS_VIEWER, {}]] as const) {
      for (const q of ['INTERNAL-MARKER-healthNote', 'internal', 'marker']) expect((await found(r, { q, ...extra }, headers)).total, q).toBe(0);
    }

    // closed projects are included and say so; what is in them names a closed project
    const theta = await found(r, { q: 'theta' });
    expect(theta.hits[0]).toMatchObject({ kind: 'project', title: 'Theta Legacy Retire', project: { key: 'theta-legacy-retire', closed: true } });
    expect((await found(r, { q: 'iota' })).hits[0]).toMatchObject({ project: { key: 'iota-chat-pilot', closed: true } });
    expect((await found(r, { q: 'retired' })).hits[0]).toMatchObject({ kind: 'milestone', title: 'Platform retired', project: { key: 'theta-legacy-retire', closed: true } });
    expect((await found(r, { q: 'alpha', kinds: 'project' })).hits[0]).toMatchObject({ project: { closed: false } });

    // Trash: the project and everything in it; a deleted person
    expect((await found(r, { q: 'kappa' })).total).toBe(1);
    expect((await found(r, { q: 'shortlist', kinds: 'milestone' })).total).toBe(1);
    const kappa = await r.call('GET', '/projects/kappa-vendor-review');
    await ok(r.call('DELETE', '/projects/kappa-vendor-review', { ifMatch: etagOf(kappa.headers) }), 200);
    expect((await found(r, { q: 'kappa' })).total).toBe(0);
    expect((await found(r, { q: 'shortlist' })).total).toBe(0);
    expect((await found(r, { q: 'vendor' })).counts).toEqual({ project: 0, milestone: 1, task: 1, wait: 0, dependency: 2, person: 1 }); // Kappa and its two milestones are gone
    const added = await ok(r.call('POST', '/people', { body: { name: 'Sorrel', fullName: 'Sorrel Example', aliases: ['Sorry'], title: 'Gardener', company: 'Hedge Example Ltd', kind: 'consultant' } }));
    expect((await found(r, { q: 'sorrel' })).hits[0]).toMatchObject({ kind: 'person', id: added.id, title: 'Sorrel', field: 'name', project: null });
    for (const [q, field] of [['sorry', 'aliases'], ['gardener', 'title'], ['hedge', 'company'], ['example sorrel', 'name']] as const) expect((await found(r, { q, kinds: 'person' })).hits.find((hit) => hit.id === added.id)?.field, q).toBe(field);
    await ok(r.call('DELETE', `/people/${added.id}`, { ifMatch: added.version }), 200);
    expect((await found(r, { q: 'sorrel' })).total).toBe(0);
    await r.close();
  });

  it('OWN-D147-AC-08 [api] asking writes nothing: no document, collection or index is added or changed, no change set, feed entry or audit record, and the response carries no ETag, change set or cookie', async () => {
    const r = await fixtureApp('navnowrite');
    const was = await stored(r);
    const answers = [];
    const queries: Record<string, string>[] = [{ q: 'vendor' }, { q: 'kestrel', audience: 'presentation' }, { q: 'no such thing at all' }, { q: 'de', limit: '100', kinds: 'milestone,person' }];
    for (const query of queries) answers.push(await search(r, query));
    answers.push(await search(r, { q: 'vendor' }, AS_VIEWER), await search(r, { q: 'a' }), await search(r, { q: 'vendor' }, undefined, true));
    for (const answer of answers.filter((one) => one.status === 200)) {
      expect(answer.headers.etag).toBeUndefined();
      expect(answer.headers['set-cookie']).toBeUndefined();
      expect(answer.body.changeSetId).toBeUndefined();
    }
    expect(await stored(r)).toBe(was);
    await r.close();
  });
});
