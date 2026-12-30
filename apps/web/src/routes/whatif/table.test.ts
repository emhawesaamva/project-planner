// Owner 2026-12-30: sort and filter of the What if table. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { parseFilters } from '../../components/index.ts';
import { parseSort } from '../projects/projects.ts';
import type { ProjectRow, Schedule } from '../projects/projects.ts';
import { SORT_KEYS, clearTable, parseChanged, serverQuery, sortValuesOf, visibleRows, withChanged } from './table.ts';
import type { Impact } from './whatif.ts';

const row = (id: string, finish: string | null, patch: Partial<ProjectRow> = {}): ProjectRow => ({ id, key: id, title: `Project ${id}`, groupName: null, lifecycle: 'active', startDate: '2027-02-01', schedule: { state: finish === null ? 'unscheduled' : 'scheduled', finish: finish ?? '2026-12-04', missing: finish === null ? ['size'] : [] } as unknown as Schedule, ...patch }) as ProjectRow;
const answer = (...changes: [string, string | null, string | null, boolean?, boolean?][]): Pick<Impact, 'finishChanges'> => ({ finishChanges: changes.map(([projectId, before, after, hadSchedule = true, hasSchedule = true]) => ({ projectId, projectKey: projectId, before, after, hadSchedule, hasSchedule })) });
const url = (text: string) => new URLSearchParams(text);
const filters = (text: string) => parseFilters(url(text));

describe('sorting the What if table (owner 2026-12-30)', () => {
  it('[unit] every column has a value: the what-if start where there is one, else the start of now; dates as days, not as they are written; none is null', () => {
    expect(sortValuesOf(row('a', '2027-02-24', { groupName: 'Platform' }), null, null)).toEqual({ project: 'Project a', group: 'Platform', start: '2027-02-01', whatif: '2027-02-01', end: '2027-02-24', whatifEnd: '2027-02-24', difference: 0 });
    expect(sortValuesOf(row('a', null, { startDate: null }), '2027-03-01', null)).toMatchObject({ group: null, start: null, whatif: '2027-03-01', end: null, whatifEnd: null, difference: 0 });
  });

  it('[unit] the What-if End and the difference go by the answer of the server: working days with their sign, under a day apart from no change, and no number for an End date gained or lost', () => {
    const of = (impact: Pick<Impact, 'finishChanges'>, finish: string | null = '2027-02-24') => { const { whatifEnd, difference } = sortValuesOf(row('a', finish), '2027-02-08', impact); return [whatifEnd, difference]; };
    expect(of(answer(['a', '2027-02-24', '2027-03-03']))).toEqual(['2027-03-03', 5]);
    expect(of(answer(['a', '2027-02-24', '2027-02-17']))).toEqual(['2027-02-17', -5]);
    expect(of(answer(['a', '2027-02-13', '2027-02-14']))).toEqual(['2027-02-14', 0.5]); // a Saturday and the Sunday after it
    expect(of(answer(['a', '2027-02-14', '2027-02-13']))).toEqual(['2027-02-13', -0.5]);
    expect(of(answer(['b', '2027-02-24', '2027-03-03']))).toEqual(['2027-02-24', 0]); // another project's change
    expect(of(answer(['a', '2027-02-24', null]))).toEqual([null, null]);
    expect(of(answer(['a', '2027-02-24', '2027-02-24', true, false]))).toEqual([null, null]); // the day stands in for an End date that is gone
    expect(of(answer(['a', '2026-12-04', '2027-03-03', false, true]), null)).toEqual(['2027-03-03', null]);
    expect(of(answer(['a', '2026-12-04', '2027-03-03', false, false]), null)).toEqual([null, 0]); // none before and none after
  });

  it('[unit] the sort of the URL names a column of this table or is not used', () => {
    expect(parseSort('-whatifEnd', SORT_KEYS)).toEqual({ key: 'whatifEnd', direction: 'desc' });
    expect(parseSort('scope', SORT_KEYS)).toBeNull();
  });
});

describe('filtering the What if table (owner 2026-12-30)', () => {
  const rows = [row('a', '2027-02-24'), row('b', '2027-02-24', { lifecycle: 'paused' }), row('c', '2027-02-24', { lifecycle: 'proposed' })];
  const ids = (...args: Parameters<typeof visibleRows>) => visibleRows(...args).map((one) => one.id);

  it('[unit] the server is asked for goal, person, group and text, and never for a lifecycle: that is read from the rows, and a closed one has none', () => {
    expect(serverQuery(filters(''))).toBeNull();
    expect(serverQuery(filters('lifecycle=complete'))).toBeNull();
    expect(serverQuery(filters('goal=g1,g2&person=p1&group=none&q=audit&lifecycle=paused'))).toEqual({ goal: 'g1,g2', person: 'p1', group: 'none', q: 'audit' });
    expect(ids(rows, filters(''), null, null)).toEqual(['a', 'b', 'c']);
    expect(ids(rows, filters('lifecycle=paused,proposed'), null, null)).toEqual(['b', 'c']);
    expect(ids(rows, filters('lifecycle=complete'), null, null)).toEqual([]);
  });

  it('[unit] every filter that is on must hold, and the order of the rows stays', () => {
    expect(ids(rows, filters('group=g1'), new Set(['c', 'a']), null)).toEqual(['a', 'c']);
    expect(ids(rows, filters(''), null, new Set(['b']))).toEqual(['b']);
    expect(ids(rows, filters('group=g1&lifecycle=paused'), new Set(['a', 'b']), new Set(['a', 'b']))).toEqual(['b']);
    expect(ids(rows, filters(''), null, new Set())).toEqual([]);
  });

  it('[unit] "Changed by the what-if only" is `changed=1`; Clear all takes every filter off and keeps the sort', () => {
    expect([url('changed=1'), url('changed=0'), url('')].map(parseChanged)).toEqual([true, false, false]);
    expect(withChanged(url('sort=-start'), true).toString()).toBe('sort=-start&changed=1');
    expect(withChanged(url('sort=-start&changed=1'), false).toString()).toBe('sort=-start');
    expect(clearTable(url('goal=g1&person=p1&group=x&lifecycle=paused&q=a&changed=1&sort=-start')).toString()).toBe('sort=-start');
  });
});
