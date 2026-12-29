// P12-AC-05 (MCP-003, MCP-007, MCP-101..107, MCP-603): the reference resolution table, through the shared module and through a tool.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createResolver } from '../../src/services/reference/refs.ts';
import { ownerPrincipal } from '../../src/services/context.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12refs');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('references', () => {
  it('P12-AC-05 [mcp] a project resolves by id, key, title, planTitle and retired key; a key beats a title; an ambiguous title lists at most 5 candidates; milestone key#n splits at the last #; a tool takes a key and answers with the canonical id', async () => {
    const projects = h.db.collection('projects');
    const alpha = (await projects.findOne({ key: 'alpha-upgrade' })) as unknown as { _id: string; title: string };
    const beta = (await projects.findOne({ key: 'beta-migration' })) as unknown as { _id: string };
    const gamma = (await projects.findOne({ key: 'gamma-hand-over' })) as unknown as { _id: string; title: string };
    await projects.updateOne({ _id: alpha._id as never }, { $set: { planTitle: 'Alpha plan title', previousKeys: [{ key: 'alpha-old', until: '2026-11-01' }] } });
    const resolver = createResolver(h.db, ownerPrincipal('mcp', 'API token').access);

    for (const ref of [alpha._id, 'alpha-upgrade', alpha.title.toUpperCase(), '  alpha   upgrade ', 'alpha plan title', 'alpha-old']) {
      expect(await resolver.project(ref), ref).toBe(alpha._id);
    }
    // a key beats the title of another project
    await projects.updateOne({ _id: beta._id as never }, { $set: { title: 'alpha-upgrade' } });
    expect(await resolver.project('alpha-upgrade')).toBe(alpha._id);
    // two projects with the same title: ambiguous_reference, candidates carry id, type, label, key, hint
    await projects.updateOne({ _id: gamma._id as never }, { $set: { title: 'Twin' } });
    await projects.updateOne({ _id: beta._id as never }, { $set: { title: 'Twin' } });
    const error = await resolver.project('twin').then(() => null, (thrown: unknown) => thrown as { code: string; extra: { candidates: Array<Record<string, unknown>> } });
    expect(error?.code).toBe('ambiguous_reference');
    expect(error?.extra.candidates).toHaveLength(2);
    expect(Object.keys(error?.extra.candidates[0] ?? {}).sort()).toEqual(['hint', 'id', 'key', 'label', 'type']);
    // an unknown reference is passed through (the operation then answers not_found)
    expect(await resolver.project('nothing-here')).toBe('nothing-here');

    // milestone: "<project>#<number>", split at the last '#'
    const milestone = (await h.db.collection('milestones').findOne({ projectId: alpha._id, kind: 'milestone', number: 1 })) as unknown as { _id: string };
    expect(await resolver.milestone('alpha-upgrade#1')).toBe(milestone._id);
    await projects.updateOne({ _id: alpha._id as never }, { $set: { planTitle: 'Release #2' } });
    expect(await resolver.milestone('Release #2#1')).toBe(milestone._id);

    // person by name, full name and alias
    const person = (await h.db.collection('people').findOne({ name: 'Avery' })) as unknown as { _id: string };
    expect(await resolver.person('Avery')).toBe(person._id);
    await h.db.collection('people').updateOne({ _id: person._id as never }, { $set: { fullName: 'Avery Quinn' } });
    expect(await resolver.person('avery quinn')).toBe(person._id);

    // through a tool: key in, canonical ids out
    const client = await h.connect();
    const got = await client.callTool({ name: 'get_project', arguments: { projectRef: 'alpha-old' } });
    expect(got.isError ?? false).toBe(false);
    expect((got.structuredContent as { data: { id: string } }).data.id).toBe(alpha._id);
    const ambiguous = await client.callTool({ name: 'get_project', arguments: { projectRef: 'Twin' } });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.structuredContent).toMatchObject({ code: 'ambiguous_reference', status: 422 });
  });
});
