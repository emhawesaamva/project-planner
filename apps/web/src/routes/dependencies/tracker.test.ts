// P8: the pure helpers of the Dependencies screen (UI-520..522).
import { describe, expect, it } from 'vitest';
import { SECTION_ORDER, bySection, groupsForShow, isRestricted, lineSlug, milestoneText, needFromText, nextShow, noteTexts, ownersOnly, parseOwnerOnly, parseShow, parseTypes, sectionHint, sectionTitle, tileLabel, toggleType } from './tracker.ts';
import type { TrackerData, TrackerGroup, TrackerRow } from './tracker.ts';

const row = (patch: Partial<TrackerRow> = {}): TrackerRow => ({ close: '', dependencyId: 'dep_1', dependencyVersion: 1, landsLate: false, milestoneId: null, milestoneNumber: null, need: null, needCalculated: false, needFrom: '', notes: [], owner: '', ownerFrom: '', projectId: 'prj_1', projectKey: 'alpha', projectTitle: 'Alpha Upgrade', status: 'open', windowFinish: null, ...patch });
const group = (patch: Partial<TrackerGroup> = {}): TrackerGroup => ({ firstDependencyId: 'dep_1', key: 'vendor|licence', name: 'Licence', need: null, needCalculated: false, ownerFrom: '', owners: [], rows: [row()], state: 'later', type: 'vendor', ...patch });

describe('tracker helpers', () => {
  it('OWN-D168 [unit] "Owner only" keeps the whole lines whose Owner cell names the person, also in a team that stands in, and counts the tiles over them', () => {
    const owned = (key: string, state: TrackerGroup['state'], ...owners: string[]) => group({ key, state, owners, rows: owners.length ? owners.map((owner) => row({ owner })) : [row()] });
    const team = group({ key: 'team', state: 'soon', owners: ['Avery, Quinn'], ownerFrom: 'team on that project', rows: [row({ owner: 'Avery, Quinn', ownerFrom: 'team on that project' })] });
    const groups = [owned('mine', 'overdue', 'Quinn'), owned('shared', 'later', 'Avery', 'Quinn'), owned('other', 'overdue', 'Avery'), team, owned('nobody', 'nodate'), owned('over', 'done', 'Quinn')];
    const data = { groups, counts: {}, soonUntil: '2027-01-03', today: '2026-12-04' } as unknown as TrackerData;
    const mine = ownersOnly(data, new Set(['Quinn']), false);
    expect(mine.groups.map((one) => one.key)).toEqual(['mine', 'shared', 'team', 'over']);
    expect(mine.counts).toEqual({ rows: 5, open: 3, overdue: 1, soon: 1, later: 1, nodate: 0, done: 1, noOwner: 0 });
    expect(ownersOnly(data, new Set(), true).groups.map((one) => one.key)).toEqual(['nobody']);
    expect(ownersOnly(data, new Set(['Quin']), false).groups).toEqual([]);
    expect([parseOwnerOnly(new URLSearchParams('person=p&role=owner')), parseOwnerOnly(new URLSearchParams('person=p'))]).toEqual([true, false]);
  });

  it('UI-521 [unit] the sections are Overdue, Due in the next N days, Later, No date, Tied to finished work, in that order, and the soon title names the setting', () => {
    expect(SECTION_ORDER.map((state) => sectionTitle(state, 30))).toEqual(['Overdue', 'Due in the next 30 days', 'Later', 'No date', 'Tied to finished work']);
    expect(sectionTitle('soon', null)).toBe('Due soon');
    expect(sectionHint('overdue', '2027-01-03')).toBe('The needed-by date has passed and the dependency is still open.');
    expect(sectionHint('soon', '2027-01-03')).toBe('Needed by 1/3/27 or earlier.');
  });

  it('UI-520 [unit] the tile labels and the view a tile chooses: sections by state, "No owner" the open lines without an owner, an unknown value is everything', () => {
    expect(['open', 'overdue', 'soon', 'nodate', 'noOwner', 'done'].map((tile) => tileLabel(tile as never, 30))).toEqual(['Open', 'Overdue', 'Due in 30 days', 'No date', 'No owner', 'Tied to finished work']);
    const groups = [group({ key: 'a', state: 'overdue', owners: ['Quinn'] }), group({ key: 'b', state: 'soon' }), group({ key: 'c', state: 'done' })];
    expect(groupsForShow(groups, null).map((g) => g.key)).toEqual(['a', 'b', 'c']);
    expect(groupsForShow(groups, 'overdue').map((g) => g.key)).toEqual(['a']);
    expect(groupsForShow(groups, 'noOwner').map((g) => g.key)).toEqual(['b']); // the done line has no owner too, but is not open
    expect(parseShow('noOwner')).toBe('noOwner');
    expect(parseShow('later')).toBeNull();
    expect(parseShow(null)).toBeNull();
    expect([...bySection(groups).keys()]).toEqual(['overdue', 'soon', 'done']);
  });

  it('UI-522 [unit] the needed-by source comes from the row the group names as first: milestone, window or the date typed on the dependency', () => {
    expect(needFromText(group({ rows: [row({ needFrom: 'milestone', milestoneNumber: 2, projectTitle: 'Beta Migration' })] }))).toBe('date of Beta Migration milestone 2');
    expect(needFromText(group({ rows: [row({ needFrom: 'window', windowFinish: '2027-01-04' })] }))).toBe('window to 1/4/27');
    expect(needFromText(group({ rows: [row({ needFrom: 'window' })] }))).toBe('window');
    expect(needFromText(group({ rows: [row({ needFrom: 'page' })] }))).toBe('needed-by date on the dependency');
    expect(needFromText(group({ rows: [row({ needFrom: '' })] }))).toBe('');
    expect(needFromText(group({ firstDependencyId: null }))).toBe('');
    expect(needFromText(group({ firstDependencyId: 'dep_2', rows: [row({ dependencyId: 'dep_1', needFrom: 'page' }), row({ dependencyId: 'dep_2', needFrom: 'milestone', milestoneNumber: 1 })] }))).toBe('date of Alpha Upgrade milestone 1');
  });

  it('UI-522 [unit] notes are the rows\' notes and close reasons without repeats; a key ending in restricted is a restricted line; slugs are id-safe; rows read "milestone n" or "no milestone"', () => {
    expect(noteTexts(group({ rows: [row({ notes: ['Conflict to resolve', 'x'] }), row({ dependencyId: 'dep_2', notes: ['x'], close: 'Alpha is complete' })] }))).toEqual(['Conflict to resolve', 'x', 'Alpha is complete']);
    expect(isRestricted(group({ key: 'project|restricted' }))).toBe(true);
    expect(isRestricted(group())).toBe(false);
    expect(lineSlug('project|alpha upgrade milestone 1|prj_X:mil_Y')).toBe('project-alpha-upgrade-milestone-1-prj-x-mil-y');
    expect(milestoneText(row({ milestoneNumber: 3 }))).toBe('milestone 3');
    expect(milestoneText(row())).toBe('no milestone');
  });
});

describe('UC-42 a filter toggle starts from the live URL', () => {
  const KNOWN = ['system', 'vendor', 'decision'];
  /** One tick of a Type box, as the screen does it: read the live parameters, toggle, write them back. */
  const tick = (search: string, type: string): string => {
    const params = new URLSearchParams(search);
    const next = toggleType(parseTypes(params, KNOWN), type);
    params.delete('type');
    if (next.length > 0) params.set('type', next.join(','));
    return params.toString();
  };
  it('UC-42-AC-01 [unit] two quick ticks are two changes: the second starts from what the first wrote, not from the render', () => {
    const first = tick('goal=g1', 'vendor');
    expect(first).toBe('goal=g1&type=vendor');
    const second = tick(first, 'decision'); // the render still shows no type ticked
    expect(decodeURIComponent(second)).toBe('goal=g1&type=vendor,decision');
    expect(decodeURIComponent(tick(second, 'vendor'))).toBe('goal=g1&type=decision');
    expect(tick('type=vendor', 'vendor')).toBe('');
  });
  it('UC-42-AC-01 [unit] the types of the URL are read once each, repeated or comma-separated, unknown ones dropped', () => {
    expect(parseTypes(new URLSearchParams('type=vendor,system&type=vendor&type=nope'), KNOWN)).toEqual(['vendor', 'system']);
    expect(parseTypes(new URLSearchParams(''), KNOWN)).toEqual([]);
  });
  it('UC-42-AC-01 [unit] a tile pressed twice quickly goes on and then off: the second press reads the live `show`', () => {
    const afterFirst = nextShow(parseShow(null), 'overdue');
    expect(afterFirst).toBe('overdue');
    expect(nextShow(parseShow(afterFirst), 'overdue')).toBeNull();
    expect(nextShow('overdue', 'soon')).toBe('soon');
    expect(nextShow('overdue', 'open')).toBeNull();
  });
});
