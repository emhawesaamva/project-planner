// OWN-D176: the text rule of SEC-303 judges what a person or a client sends, never what is stored. A record from before the rule may hold a C1 control, a
// direction override or isolate, and in an address a tab: an undo and a redo write it back letter by letter, on the record the change was made to and on every
// record that only came along, and no undo is refused because of it. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@pp/schema';
import { makeProject } from '../support/projects.ts';
import type { Made } from '../support/projects.ts';
import { refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';
import { dropTestDbs } from '../support/testdb.ts';

let r: Ref;
beforeAll(async () => { r = await refApp({ label: 'p9text', env: { PP_RATE_LIMIT_ENABLED: 'false', PP_RATE_GLOBAL_PER_MIN: '6000' } }); });
afterAll(async () => { await r.close(); await dropTestDbs(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any };
type Op = Record<string, unknown>;
type Doc = Record<string, unknown>;

const OLD = ['with\u202ean override\u202c', 'with \u2067an isolate\u2069', 'with\u0085a control\u009b'] as const;
let serial = 0;
const label = (stem: string): string => `${stem} ${(serial += 1)}`;
const stored = async (collection: string, id: string): Promise<Doc> => (await r.db.collection(collection).findOne({ _id: id as never })) as unknown as Doc;
const versionOf = async (collection: string, id: string): Promise<number> => Number((await stored(collection, id)).version);
const undo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/undo`, { body: {} });
const redo = (id: string): Promise<Answer> => r.call('POST', `/changes/${id}/redo`, { body: {} });
const done = async (answer: Promise<Answer>): Promise<string> => { const { status, body } = await answer; expect(status, JSON.stringify(body)).toBe(201); return body.changeSetId as string; };
const change = async (operations: Op[]): Promise<{ id: string; ids: Record<string, string> }> => {
  const answer = await r.call('POST', '/changes', { body: { operations: await Promise.all(operations.map(async (op) => (op.op === 'create' ? op : { ...op, expectedVersion: await versionOf(String(op.entity), String(op.id)) }))) } });
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return { id: answer.body.changeSetId, ids: answer.body.data.idMap };
};
const edit = async (entity: string, id: string, data: Op): Promise<string> => (await change([{ op: 'update', entity, id, data }])).id;
const add = async (entity: string, data: Op): Promise<string> => (await change([{ op: 'create', entity, tempId: 'x', data }])).ids.x as string;
/** What an old record may hold: put there in the database, as no request can. */
const hold = async (entity: string, id: string, data: Doc): Promise<void> => void (await r.db.collection(entity).updateOne({ _id: id as never }, { $set: data }));
const project = (data: Op = {}): Promise<Made> => makeProject(r, { key: `old-${(serial += 1)}`, type: 'work', startDate: '2027-02-01', lifecycle: 'active', ...data });
const without = (doc: Doc): Doc => Object.fromEntries(Object.entries(doc).filter(([key]) => !['version', 'updatedAt', 'updatedBy'].includes(key)));

describe('OWN-D176: undo and redo write stored text back as it is', () => {
  it('OWN-D176-AC-01 [api] an edit of another field is undone and redone, and every text of the record stays letter by letter: a project, a milestone, a task, a wait, a dependency, an allocation, a person, a goal, a group, a calendar window, an attachment and the settings', async () => {
    for (const old of OLD) {
      const p = await project();
      const person = await add('people', { name: label('Person'), kind: 'team' });
      const ref = [{ system: 'jira', key: `KEY ${old}`, url: null, note: `Note ${old}` }];
      const cases: [string, string, Doc, Op][] = [
        ['projects', p.id, { title: `Title ${serial} ${old}`, summary: `Summary ${old}`, healthNote: `Health ${old}`, brief: `Brief ${old}` }, { tags: ['other'] }],
        ['milestones', await add('milestones', { projectId: p.id, name: 'M' }), { name: `M ${old}`, doneWhen: `Done ${old}`, dateNote: `Date ${old}`, externalRefs: ref, externalRefKeys: [`jira:key ${old}`] }, { date: '2027-03-12' }],
        ['tasks', await add('tasks', { projectId: p.id, name: 'T' }), { name: `T ${old}`, description: `How ${old}`, externalRefs: ref, externalRefKeys: [`jira:key ${old}`] }, { effortDays: 3 }],
        ['waits', await add('waits', { projectId: p.id, name: 'W', startDate: '2027-02-15', days: 5 }), { name: `W ${old}`, description: `Why ${old}` }, { days: 6 }],
        ['dependencies', await add('dependencies', { projectId: p.id, type: 'vendor', title: 'D' }), { title: `D ${old}`, ownerText: `Owner ${old}`, whenNote: `When ${old}` }, { needBy: '2027-03-12' }],
        ['assignments', await add('assignments', { projectId: p.id, personId: person, allocationPercent: 40 }), { role: `Role ${old}` }, { allocationPercent: 50 }],
        ['people', person, { name: `Person ${serial} ${old}`, fullName: `Full ${serial} ${old}`, aliases: [`Alias ${serial} ${old}`], company: `Company ${old}`, team: `Team ${old}`, title: `Job ${old}`, wikiPage: `Page\t${old}`, capacity: [{ from: null, percent: 80, note: `Note ${old}` }] }, { color: '#336699' }],
        ['goals', await add('goals', { name: label('Goal'), color: '#336699' }), { name: `Goal ${serial} ${old}` }, { color: '#2A78D6' }],
        ['groups', await add('groups', { name: label('Group') }), { name: `Group ${serial} ${old}` }, { name: label('Another group') }],
        ['events', await add('events', { name: label('Window'), kind: 'other', start: '2027-01-11', finish: '2027-01-15', scope: 'all' }), { name: `Window ${old}` }, { finish: '2027-01-18' }],
        ['attachments', await add('attachments', { projectId: p.id, title: 'A', url: 'https://example.test/a', kind: 'link' }), { title: `A ${old}`, note: `Note ${old}`, url: `https://example.test/Cafe\u0301/${old}` }, { title: 'Another title' }],
      ];
      for (const [entity, id, texts, other] of cases) {
        await hold(entity, id, texts);
        const before = without(await stored(entity, id));
        const made = await edit(entity, id, other);
        const after = without(await stored(entity, id));
        await done(undo(made));
        expect(without(await stored(entity, id)), `${entity}, undone`).toEqual(before);
        await done(redo(made));
        expect(without(await stored(entity, id)), `${entity}, redone`).toEqual(after);
      }
      await hold('settings', 'settings', { installationName: `Planner ${old}` });
      const settings = await r.call('PATCH', '/settings', { ifMatch: await versionOf('settings', 'settings'), body: { staleDaysDefault: 20 + (serial % 9) } });
      expect(settings.status, JSON.stringify(settings.body)).toBe(200);
      await done(undo(settings.body.changeSetId as string));
      expect((await stored('settings', 'settings')).installationName).toBe(`Planner ${old}`);
    }
  });

  it('OWN-D176-AC-02 [api] a deleted record comes back with the texts it had, and an older change of a text is undone after a newer one, back to the first text', async () => {
    for (const old of OLD) {
      const p = await project();
      for (const [entity, id, texts] of [
        ['milestones', await add('milestones', { projectId: p.id, name: 'M' }), { name: `M ${old}`, doneWhen: `Done ${old}` }],
        ['tasks', await add('tasks', { projectId: p.id, name: 'T' }), { name: `T ${old}`, externalRefs: [{ system: 'jira', key: 'KEY-1', url: null, note: `Note ${old}` }] }],
        ['waits', await add('waits', { projectId: p.id, name: 'W', startDate: '2027-02-15', days: 5 }), { name: `W ${old}` }],
        ['goals', await add('goals', { name: label('Goal'), color: '#336699' }), { name: `Goal ${serial} ${old}` }],
      ] as [string, string, Doc][]) {
        await hold(entity, id, texts);
        const before = without(await stored(entity, id));
        await done(undo((await change([{ op: 'delete', entity, id }])).id));
        expect(without(await stored(entity, id)), `${entity}, deleted and undone`).toEqual(before);
      }
      const title = `Title ${serial} ${old}`;
      await hold('projects', p.id, { title });
      const removed = await r.call('DELETE', `/projects/${p.id}`, { ifMatch: await versionOf('projects', p.id) });
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      await done(undo(removed.body.changeSetId as string));
      expect((await stored('projects', p.id)).title).toBe(title);
      const first = await edit('projects', p.id, { title: label('Second') });
      const second = await edit('projects', p.id, { title: label('Third') });
      await done(undo(second));
      await done(undo(first));
      expect((await stored('projects', p.id)).title).toBe(title);
    }
  });

  it('OWN-D176-AC-03 [api] a record that only comes along keeps its text, and the undo is not refused for it: the milestones and waits of a start-date move, the milestones that make room, and the project of a goal that comes back', async () => {
    for (const old of OLD) {
      const p = await project();
      const title = `Title ${serial} ${old}`;
      await hold('projects', p.id, { title });
      // a start-date move carries what has a date
      const dated = await add('milestones', { projectId: p.id, name: 'Dated', date: '2027-03-10' });
      const wait = await add('waits', { projectId: p.id, name: 'W', startDate: '2027-02-15', days: 5 });
      await hold('milestones', dated, { name: `Dated ${old}` });
      await hold('waits', wait, { name: `W ${old}` });
      const rows = async (): Promise<Doc[]> => [without(await stored('milestones', dated)), without(await stored('waits', wait)), without(await stored('projects', p.id))];
      const before = await rows();
      const move = await edit('projects', p.id, { startDate: '2027-02-08' });
      const moved = await rows();
      expect(moved[0]?.date).not.toBe(before[0]?.date); // it was carried
      await done(undo(move));
      expect(await rows()).toEqual(before);
      await done(redo(move));
      expect(await rows()).toEqual(moved);
      // the first milestone goes and comes back: the others make room
      const first = await add('milestones', { projectId: p.id, name: 'First', number: 1 });
      const numbered = await stored('milestones', dated);
      expect(numbered.number).toBe(2);
      const gone = (await change([{ op: 'delete', entity: 'milestones', id: first }])).id;
      expect((await stored('milestones', dated)).number).toBe(1);
      await done(undo(gone));
      expect(without(await stored('milestones', dated))).toEqual(without(numbered));
      expect((await stored('projects', p.id)).title).toBe(title);
      // a goal is deleted while its project is in the trash, the project is restored, and the goal's delete is undone
      const goal = await add('goals', { name: label('Goal'), color: '#336699' });
      await edit('projects', p.id, { goalIds: [goal] });
      expect((await r.call('DELETE', `/projects/${p.id}`, { ifMatch: await versionOf('projects', p.id) })).status).toBe(200);
      const removed = await r.call('DELETE', `/goals/${goal}`, { ifMatch: await versionOf('goals', goal) });
      expect(removed.status, JSON.stringify(removed.body)).toBeLessThan(300);
      const restored = await r.call('POST', `/projects/${p.id}/restore`, { ifMatch: await versionOf('projects', p.id), body: {} });
      expect(restored.status, JSON.stringify(restored.body)).toBe(200);
      await done(undo(removed.body.changeSetId as string));
      expect((await stored('projects', p.id)).title).toBe(title);
      expect(await stored('goals', goal)).not.toBeNull();
    }
  });

  it('OWN-D176-AC-04 [api] a redo of a change set from before the rule writes the texts that were sent then', async () => {
    for (const old of OLD) {
      const p = await project();
      const made = await change([{ op: 'create', entity: 'tasks', tempId: 'x', data: { projectId: p.id, name: 'Before the rule', description: 'Text' } }, { op: 'update', entity: 'projects', id: p.id, data: { title: label('Before the rule') } }]);
      const name = `Before the rule ${serial} ${old}`;
      await r.db.collection('changeSets').updateOne({ _id: made.id as never }, { $set: { 'operations.0.data.name': name, 'operations.1.data.title': name } });
      await done(undo(made.id));
      await done(redo(made.id));
      expect((await stored('projects', p.id)).title).toBe(name);
      expect(await r.db.collection('tasks').countDocuments({ projectId: p.id, name })).toBe(1);
    }
  });

  it('OWN-D176-AC-09 [api] an order of more than 500 people from before the limit stays whole when another setting is changed and that is undone and redone; sent, it is refused', async () => {
    const long = Array.from({ length: 501 }, () => newId('per'));
    const one = await stored('people', await add('people', { name: label('Many'), kind: 'team' }));
    await r.db.collection('people').insertMany(long.map((id, at) => ({ ...one, _id: id as never, name: `Many ${serial} no ${at}` })));
    const { peopleOrder } = await stored('settings', 'settings');
    await hold('settings', 'settings', { peopleOrder: long });
    try {
      const patch = async (body: Op): Promise<Answer> => r.call('PATCH', '/settings', { ifMatch: await versionOf('settings', 'settings'), body });
      const made = await patch({ staleDaysDefault: 77 });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      await done(undo(made.body.changeSetId as string));
      expect((await stored('settings', 'settings')).peopleOrder).toEqual(long);
      await done(redo(made.body.changeSetId as string));
      expect((await stored('settings', 'settings')).peopleOrder).toEqual(long);
      const sent = await patch({ peopleOrder: long });
      expect([sent.status, sent.body.errors?.[0]?.path]).toEqual([422, '/peopleOrder']);
    } finally { await hold('settings', 'settings', { peopleOrder }); await r.db.collection('people').deleteMany({ _id: { $in: long as never[] } }); }
  });
});
