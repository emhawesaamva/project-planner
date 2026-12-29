// R3-WHATIF (OWN-D138, OWN-D144): the draft and the words of the What if screen. 1/18/27 and 2/15/27 (Mondays) are holidays. Synthetic values only.
import { describe, expect, it } from 'vitest';
import type { LoadRow } from '../people/load.ts';
import type { ProjectRow, Schedule } from '../projects/projects.ts';
import { DRAFT_KEY, createDraftStore, readDraft } from './draft.ts';
import type { Answer, Impact } from './whatif.ts';
import { appliedText, compareLabel, compareLoad, differenceText, effectLines, endOf, leftOutText, movesOf, operationsOf, overLines, tooMany, warningLines, workLines } from './whatif.ts';

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({
  anchor: null, doneDays: null, driver: 'effort', durationWorkingDays: 10, effortFinish: null, finish: '2027-02-24', finishSource: 'calculated', governingDeadline: null, lastMilestoneDate: null, lastMilestoneId: null,
  lastWaitEnd: null, waitDays: 0, missing: [], ratePerDay: 0.56, remainingDays: 10, sizeBand: 'S', sizeDays: 10, sizeSource: 'entered', start: '2027-02-01', state: 'scheduled', ...patch,
});
const project = (id: string, patch: Partial<ProjectRow> = {}): ProjectRow => ({
  id, key: id, title: `Project ${id}`, planTitle: null, groupId: null, groupName: null, goalIds: [], type: 'work', lifecycle: 'active', health: 'on-track', statusLabel: 'Active', startDate: '2027-02-01', version: 3, finishDate: null,
  sizeDays: null, remainingDays: null, schedule: schedule(), who: [], people: [], nextMilestone: null, deadlines: 0, dependenciesOpen: 0, noteCount: 0, tags: [], epic: null, updatedAt: '2026-12-01T00:00:00.000Z', allocations: null, ...patch,
});
const memory = (first: Record<string, string> = {}) => {
  const kept = new Map(Object.entries(first));
  return { kept, storage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } } };
};
const finish = (...changes: [string, string | null, string | null, boolean?, boolean?][]): Pick<Impact, 'finishChanges'> => ({ finishChanges: changes.map(([projectId, before, after, hadSchedule = true, hasSchedule = true]) => ({ projectId, projectKey: projectId, before, after, hadSchedule, hasSchedule })) });

describe('the what-if draft (OWN-D144)', () => {
  it('OWN-D144-AC-01 [unit] the draft is mirrored to the storage of the tab and read back; a start set back to the saved one is no change; clearing empties both; what is not a draft is ignored; blocked storage still keeps it in memory', () => {
    const { kept, storage } = memory();
    const store = createDraftStore(() => storage);
    let told = 0;
    store.subscribe(() => { told += 1; });
    store.set('a', '2027-03-01', '2027-02-01');
    store.set('b', '2027-04-01', null);
    expect(createDraftStore(() => storage).get()).toEqual({ a: { start: '2027-03-01', base: '2027-02-01' }, b: { start: '2027-04-01', base: null } });
    store.set('a', '2027-02-01', '2027-02-01');
    expect(Object.keys(store.get())).toEqual(['b']);
    store.drop(['a']); // nothing to drop: nobody is told
    expect(told).toBe(3);
    store.clear();
    expect(store.get()).toEqual({});
    expect(kept.has(DRAFT_KEY)).toBe(false);
    for (const text of [null, '', '[]', '3', 'null', '{"a":1}', '{"a":{"start":"soon","base":null}}', '{"a":{"start":"2027-03-01"}}']) expect(readDraft(text), String(text)).toEqual({});
    const blocked = createDraftStore(() => { throw new Error('blocked'); });
    blocked.set('a', '2027-03-01', null);
    expect(blocked.get()).toEqual({ a: { start: '2027-03-01', base: null } });
  });

  it('OWN-D144-AC-01 [unit] against the plan as it is now: a saved start that changed meanwhile is a conflict, one that became the what-if start is no change, a project no longer in the plan is left out; a new version alone is no conflict and is the one sent', () => {
    const draft = { a: { start: '2027-03-01', base: '2027-02-01' }, b: { start: '2027-03-01', base: '2027-01-11' }, c: { start: '2027-02-01', base: '2027-01-11' }, d: { start: '2027-03-01', base: '2027-02-01' } };
    const moves = movesOf([project('a', { version: 9 }), project('b'), project('c'), project('e')], draft);
    expect(moves.rows.map((row) => row.id)).toEqual(['a', 'b']);
    expect([...moves.conflicts]).toEqual(['b']);
    expect(moves.same).toEqual(['c']);
    expect(moves.gone).toEqual(['d']);
    expect(operationsOf(moves.rows, draft)[0]).toEqual({ op: 'update', entity: 'projects', id: 'a', expectedVersion: 9, data: { startDate: '2027-03-01' } }); // no `carry`: what is dated goes with it
    expect(tooMany(500)).toBeNull();
    expect(tooMany(501)).toBe('This would move 501 projects; one change holds at most 500. Reset some of them.');
  });
});

describe('what the screen says (OWN-D144)', () => {
  it('OWN-D144-AC-01 [unit] the End date of a row and the difference in working days, holidays and weekends left out', () => {
    expect(endOf(project('a'), '2027-02-08', finish(['a', '2027-02-12', '2027-02-16']))).toEqual({ text: '2/16/27', difference: '1 working day later', kind: 'later' });
    expect(endOf(project('a'), null, finish(['a', '2027-02-24', '2027-02-17']))).toMatchObject({ difference: '5 working days earlier', kind: 'earlier' }); // a project that was not moved is said too
    expect(endOf(project('a'), '2027-02-08', finish())).toEqual({ text: '2/24/27', difference: 'No change', kind: 'none' });
    expect(endOf(project('a'), '2027-02-08', finish(['a', '2027-02-24', null]))).toMatchObject({ text: 'Beyond the planning horizon', kind: 'lost' });
    expect(differenceText('2027-02-13', '2027-02-16')).toBe('Less than a working day later'); // Saturday, then the Tuesday after a holiday
  });

  it('OWN-D144-AC-01 [unit] a project without a schedule has no End date to compare; a first start gives it one only when the start was all it was missing', () => {
    const none = (missing: Schedule['missing'], startDate: string | null) => project('a', { startDate, schedule: schedule({ state: 'unscheduled', missing, finish: '2026-12-04' }) });
    const placeholder = finish(['a', '2027-02-01', '2027-03-01', false, false]);
    expect(endOf(none(['size'], '2027-02-01'), '2027-03-01', placeholder)).toEqual({ text: 'No schedule (needs a size)', difference: 'No change', kind: 'none' });
    expect(endOf(none(['start', 'size'], null), '2027-03-01', placeholder)).toEqual({ text: 'No schedule (needs a size)', difference: 'No change', kind: 'none' });
    expect(endOf(none(['start'], null), '2027-03-01', finish(['a', '2027-02-01', '2027-03-01', false, true]))).toEqual({ text: '3/1/27', difference: 'Gets an End date', kind: 'gained' });
    expect(endOf(none(['start'], null), null, placeholder)).toMatchObject({ kind: 'none' });
  });

  it('OWN-D169-AC-10 [unit] What if never shows a day that stands in for an End date', () => {
    const standIn = (hadSchedule: boolean, hasSchedule: boolean) => ({ finishChanges: finish(['a', '2027-02-01', '2027-03-01']).finishChanges.map((change) => ({ ...change, hadSchedule, hasSchedule })) });
    const unstarted = project('a', { startDate: null, schedule: schedule({ state: 'unscheduled', missing: ['start'], finish: '2026-12-04' }) });
    expect(endOf(unstarted, '2027-03-01', standIn(false, false))).toMatchObject({ difference: 'No change', kind: 'none' });
    expect(endOf(unstarted, '2027-03-01', standIn(false, true))).toEqual({ text: '3/1/27', difference: 'Gets an End date', kind: 'gained' });
    const lost = endOf(project('a'), '2027-03-01', standIn(true, false));
    expect(lost).toEqual({ text: 'No schedule', difference: 'No End date any more', kind: 'unscheduled' });
    expect(effectLines(1, [lost], [])[1]).toBe('1 End date changes: 1 without an End date any more.');
  });

  it('OWN-D172-AC-02 [unit] a project that loses or gets its schedule on the same day is said to, in the table and in the summary, and once', () => {
    const day = '2027-02-24';
    const lost = finish(['a', day, day, true, false]);
    const end = endOf(project('a'), '2027-03-01', lost);
    expect(end).toEqual({ text: 'No schedule', difference: 'No End date any more', kind: 'unscheduled' });
    const work = { projectId: 'a', projectKey: 'a', before: '2027-02-12', after: null, endDate: day, workingDaysLeft: null };
    const later = { ...work, projectId: 'b', projectKey: 'b', after: '2027-02-19', workingDaysLeft: 3 };
    const works = workLines({ ...lost, workEndChanges: [work, later] }, new Map([['a', 'Alpha'], ['b', 'Beta']]));
    expect(effectLines(1, [end], [], works)).toEqual(['1 project moves.', '1 End date changes: 1 without an End date any more.', 'Beta: the work ends 2/12/27 → 2/19/27, with 3 working days left before the End date moves.']);
    // the other way round, also when only the start was moved and not first given: a start inside the time someone can work
    const without = project('a', { schedule: schedule({ state: 'unscheduled', missing: ['allocation'], finish: day }) });
    expect(endOf(without, '2027-01-11', finish(['a', day, day, false, true]))).toEqual({ text: '2/24/27', difference: 'Gets an End date', kind: 'gained' });
    expect(endOf(without, '2027-01-11', finish(['a', day, null, false, true]))).toEqual({ text: 'Beyond the planning horizon', difference: 'No change', kind: 'none' });
    // a first start that is not enough: what the server still misses is not the start
    const unstarted = project('a', { startDate: null, schedule: schedule({ state: 'unscheduled', missing: ['start'], finish: day }) });
    expect(endOf(unstarted, '2027-03-01', finish(['a', day, '2027-03-01', false, false]))).toEqual({ text: 'No schedule', difference: 'No change', kind: 'none' });
  });

  const person = (id: string, allocated: number[], over: boolean[]): LoadRow => ({ key: id, personId: id, name: id, kind: 'team', allocated, over, assigned: allocated.map((n) => n > 0), availableDays: allocated.map(() => 20), band: allocated.map(() => 'light') } as unknown as LoadRow);
  const months = ['2027-02', '2027-03'].map((ym) => ({ ym, label: ym })) as unknown as Parameters<typeof compareLoad>[0]['months'];
  const cell = (personId: string, ym: string, before: number, after: number, overBefore = false, overAfter = false): Impact['load']['changedCells'][number] => ({ rowKey: personId, personId, name: personId, ym, before, after, delta: after - before, bandBefore: 'light', bandAfter: 'full', overBefore, overAfter, availableDaysAfter: 20 });
  const load = { months, rows: [person('Avery', [70, 0], [false, false]), person('Blake', [120, 50], [true, false]), person('Casey', [45, 45], [false, false])] };
  const impact = { load: { months: [], overAllocatedBefore: [], overAllocatedAfter: [], changedCells: [cell('Avery', '2027-02', 70, 140, false, true), cell('Avery', '2027-03', 0, 115, false, true), cell('Blake', '2027-02', 120, 60, true, false), cell('Casey', '2027-02', 45.1, 45.3)] } };

  it('OWN-D144-AC-01 [unit] the load now and with the what-if starts, in whole percentages as on the Load screen; a figure that reads the same is no change; the over-allocation is the server\'s flag', () => {
    const compare = compareLoad(load, impact);
    expect(compare.rows.map((row) => [row.id, row.changed])).toEqual([['Avery', true], ['Blake', true], ['Casey', false]]);
    expect(compare.rows[0]?.cells.map((one) => [one.before, one.after])).toEqual([['70%', '140%'], ['—', '115%']]);
    expect(compare.over).toEqual([{ ym: '2027-02', before: 1, after: 1 }, { ym: '2027-03', before: 0, after: 1 }]);
    expect(overLines(compare)).toEqual(['1 person would be over 110% in Feb 2027.', '1 person would be over 110% in Mar 2027.', '1 person would no longer be over 110% in Feb 2027.']);
    expect(compareLabel('Avery', 'Mar 27', compare.rows[0]?.cells[1] as never)).toBe('Avery, Mar 27: no assignment now, 115% with the what-if starts, becomes over-allocated');
    expect(compareLabel('Casey', 'Feb 27', compare.rows[2]?.cells[0] as never)).toBe('Casey, Feb 27: 45%');
    const two = compareLoad({ months, rows: [person('Avery', [120, 0], [true, false]), person('Blake', [70, 0], [false, false])] }, { load: { ...impact.load, changedCells: [cell('Blake', '2027-02', 70, 140, false, true)] } });
    expect(two.over[0]).toEqual({ ym: '2027-02', before: 1, after: 2 });
    expect(overLines(two)).toEqual(['2 people would be over 110% in Feb 2027, 1 of them newly.']); // the figure of the table
    const plain = compareLoad(load, null);
    expect(plain.rows.some((row) => row.changed)).toBe(false);
    expect(overLines(plain)).toEqual(['No one becomes over-allocated, and no over-allocation goes away.']);
  });

  it('OWN-D163-AC-11 [unit] a project whose work ends later while its End date stays is said once, by title, straight after the End dates', () => {
    const works = workLines({ finishChanges: [], workEndChanges: [{ projectId: 'p1', projectKey: 'alpha', before: '2027-02-12', after: '2027-02-19', endDate: '2027-02-24', workingDaysLeft: 3 }] }, new Map([['p1', 'Alpha']]));
    expect(works).toEqual(['Alpha: the work ends 2/12/27 → 2/19/27, with 3 working days left before the End date moves.']);
    expect(effectLines(1, [], [], works)).toEqual(['1 project moves.', 'No End date changes.', ...works]);
  });

  it('OWN-D161-AC-06 [unit] a month in which a person has no capacity reads "not available", as on the Load screen, never 0%', () => {
    const away = { ...person('Avery', [70, 0], [false, false]), assigned: [true, true], availableDays: [20, 0] } as unknown as LoadRow;
    const none = { ...cell('Avery', '2027-03', 0, 0), availableDaysAfter: 0 };
    const [first, second] = compareLoad({ months, rows: [away] }, { load: { ...impact.load, changedCells: [none] } }).rows[0]?.cells ?? [];
    expect(first?.after).toBe('70%');
    expect(second).toMatchObject({ before: 'not available', after: 'not available', changed: false });
    expect(compareLabel('Avery', 'Mar 27', second as never)).toBe('Avery, Mar 27: not available');
  });

  it('OWN-D144-AC-01 [unit] the summary counts what moves, and the warnings are the server\'s own words, each once', () => {
    const end = (kind: 'later' | 'earlier' | 'none') => ({ text: '', difference: '', kind });
    const effect = (entity: string, id: string, field: string) => ({ entity, id, field, before: '2027-02-01', after: '2027-03-01' });
    expect(effectLines(2, [end('later'), end('later'), end('earlier'), end('none')], [effect('milestones', 'm1', 'date'), effect('milestones', 'm2', 'date'), effect('waits', 'w1', 'startDate'), effect('dependencies', 'd1', 'needBy')])).toEqual([
      '2 projects move.', '3 End dates change: 2 later, 1 earlier.', '2 milestones and 1 wait move with them.', '1 needed-by date set to a milestone\'s date follows it.',
    ]);
    expect(effectLines(1, [end('none')], [])).toEqual(['1 project moves.', 'No End date changes.']);
    const note = (code: string, text: string) => ({ key: text, code, projectId: 'a', projectKey: 'a', milestoneId: null, text });
    const answer = { warnings: [{ code: 'x', severity: 'warning', message: 'The start 2027-02-15 is a holiday.' }, { code: 'x', severity: 'warning', message: 'The start 2027-02-15 is a holiday.' }], sideEffects: [], impact: { scheduleNotes: { before: 0, after: 2, removed: [], added: [note('deadline.after_finish', 'ends after its deadline 2027-03-01'), note('person.over_allocated', 'Avery is over')] } } } as unknown as Answer;
    expect(warningLines(answer, new Map([['a', 'Project a']]))).toEqual(['The start 2/15/27 is a holiday.', 'Project a: ends after its deadline 3/1/27']);
    expect(leftOutText({ titles: ['A', 'B'] })).toBe('Not listed, because a closed project does not move: A, B.');
    expect(leftOutText({ titles: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] })).toBe('Not listed, because a closed project does not move: A, B, C, D, E and 2 more.');
    expect(appliedText(2)).toBe('Start date of 2 projects changed.');
  });
});
