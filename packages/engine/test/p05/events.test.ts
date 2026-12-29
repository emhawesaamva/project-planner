import { describe, expect, it } from 'vitest';
import { computeWindow, evInRange, eventsInMonth, eventsOnDay, extractEvents, monthIndex } from '../../src/index.ts';
import type { CalcSnapshot } from '../../src/calc-types.ts';
import type { PlanEvent } from '../../src/index.ts';

const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 40 }, { size: 'L', maxDays: 90 }, { size: 'XL', maxDays: null }];
const settings = { fiscalYearStartMonth: 10, windowMonths: 12, sizeBands: BANDS };
const TODAY = '2026-12-04';

const project = (id: string, key: string, title: string, rank: number, startDate: string) => ({ id, key, title, planTitle: null, type: 'work', lifecycle: 'active', rank, groupId: null, startDate, finishDate: null, sizeDays: 1, remainingDays: null, closure: null, deletedAt: null, brief: id === 'prj_alpha' ? 'a brief' : null });
const milestone = (over: Record<string, unknown>) => ({ projectId: 'prj_alpha', number: null, date: null, deadlineType: null, status: 'upcoming', doneWhen: null, dateNote: null, ...over });
const dep = (over: Record<string, unknown>) => ({ type: 'decision', milestoneId: null, target: null, eventId: null, needBy: null, window: null, status: 'open', whenNote: null, ...over });

// The BR-EVENTS-5 example: Alpha and Beta both carry an event dependency "Change freeze" (Beta's is resolved) and a calendar event
// has the same name and dates. Inputs are engineered so that Alpha's calculated finish is 2027-01-29 (a milestone holds it).
const snapshot = {
  settings,
  people: [{ id: 'per_avery', name: 'Avery', capacity: [] }],
  events: [{ id: 'evt_freeze', name: 'Change freeze', start: '2027-03-01', finish: '2027-03-05', scope: 'projects', projectIds: ['prj_alpha', 'prj_beta'] }, { id: 'evt_holiday', name: 'Presidents Day', start: '2027-02-15', finish: '2027-02-15', scope: 'all', projectIds: [] }],
  projects: [project('prj_alpha', 'alpha-upgrade', 'Alpha Upgrade', 1, '2026-12-14'), project('prj_beta', 'beta-migration', 'Beta Migration', 2, '2027-01-04')],
  milestones: [
    milestone({ id: 'mil_d', kind: 'deadline', name: 'Vendor support ends', date: '2027-03-15', deadlineType: 'hard' }),
    milestone({ id: 'mil_1', kind: 'milestone', number: 1, name: 'Design approved', date: '2027-01-29', doneWhen: 'signed off', dateNote: 'confirmed by Riley' }),
    milestone({ id: 'mil_u', kind: 'milestone', number: 2, name: 'Undated one', date: null }),
  ],
  tasks: [],
  assignments: [
    { id: 'asg_a', projectId: 'prj_alpha', personId: 'per_avery', allocationPercent: 100, sortOrder: 1 },
    { id: 'asg_b', projectId: 'prj_beta', personId: 'per_avery', allocationPercent: 100, sortOrder: 1 },
  ],
  dependencies: [
    dep({ id: 'dep_a1', projectId: 'prj_alpha', type: 'event', title: 'Change freeze', window: { start: '2027-03-01', finish: '2027-03-05' }, eventId: 'evt_freeze', sortOrder: 1 }),
    dep({ id: 'dep_a2', projectId: 'prj_alpha', title: 'Vendor quote', needBy: '2026-12-18', status: 'resolved', sortOrder: 2 }),
    dep({ id: 'dep_a3', projectId: 'prj_alpha', title: 'Retired option', needBy: '2027-01-08', status: 'superseded', whenNote: 'before Christmas', sortOrder: 3 }),
    dep({ id: 'dep_b1', projectId: 'prj_beta', type: 'event', title: 'Change freeze', window: { start: '2027-03-01', finish: '2027-03-05' }, status: 'resolved', sortOrder: 1 }),
  ],
} as unknown as CalcSnapshot;

describe('BR-EVENTS', () => {
  it('P05-AC-07 [unit] BR-EVENTS goldens: deadlines, milestones, windows de-duplicated across projects, unresolved need-by dates, start and end markers, in emission order', () => {
    const window = computeWindow(TODAY, settings);
    expect(window.months[0]?.label).toBe('Dec 26');
    const items = extractEvents(snapshot, TODAY, window);
    // the BR-EVENTS-5 example: deadline, milestone 1, window, ask "Retired option", start, end (Alpha), start, end (Beta); the calendar
    // freeze is shadowed by the dependency window of the same label and dates; Presidents Day is the only calendar window left
    expect(items.map((item) => `${item.type}|${item.label}`)).toEqual([
      'deadline|Alpha Upgrade · deadline: Vendor support ends',
      'milestone|Alpha Upgrade · milestone 1: Design approved',
      'milestone|Alpha Upgrade · milestone 2: Undated one', // OWN-D80: no entered date and no task, so at the date of the milestone before it, calculated
      'window|Change freeze',
      'ask|Alpha Upgrade · Retired option',
      'start|Alpha Upgrade · starts',
      'end|Alpha Upgrade · ends',
      'start|Beta Migration · starts',
      'end|Beta Migration · ends',
      'window|Presidents Day',
    ]);
    const [deadline, ms, calculated, win, ask, start, end, , betaEnd, holiday] = items;
    if (!win || !start) throw new Error('events missing');
    expect(deadline).toEqual({ type: 'deadline', level: 'day', date: '2027-03-15', end: null, fromMonth: '2027-03', toMonth: '2027-03', projectId: 'prj_alpha', refType: 'milestones', refId: 'mil_d', label: 'Alpha Upgrade · deadline: Vendor support ends', detail: null, source: 'Alpha Upgrade · Deadline (Hard)' });
    expect(ms).toEqual({ type: 'milestone', level: 'day', date: '2027-01-29', end: null, fromMonth: '2027-01', toMonth: '2027-01', projectId: 'prj_alpha', refType: 'milestones', refId: 'mil_1', label: 'Alpha Upgrade · milestone 1: Design approved', detail: 'signed off', source: 'Alpha Upgrade · milestone 1 (confirmed by Riley)' });
    expect(ms).not.toHaveProperty('calculated');
    expect(calculated).toMatchObject({ date: '2027-01-29', refId: 'mil_u', source: 'Alpha Upgrade · milestone 2 (calculated)', calculated: true });
    expect(win).toEqual({ type: 'window', level: 'day', date: '2027-03-01', end: '2027-03-05', fromMonth: '2027-03', toMonth: '2027-03', projectId: null, projectIds: ['prj_alpha'], refType: 'dependencies', refId: 'dep_a1', label: 'Change freeze', detail: null, source: 'Alpha Upgrade · Depends on' });
    expect(ask).toEqual({ type: 'ask', level: 'day', date: '2027-01-08', end: null, fromMonth: '2027-01', toMonth: '2027-01', projectId: 'prj_alpha', refType: 'dependencies', refId: 'dep_a3', label: 'Alpha Upgrade · Retired option', detail: null, source: 'Alpha Upgrade · Depends on (before Christmas)' });
    expect(start).toEqual({ type: 'start', level: 'month', date: null, end: null, fromMonth: '2026-12', toMonth: '2026-12', projectId: 'prj_alpha', refType: 'projects', refId: 'prj_alpha', label: 'Alpha Upgrade · starts', detail: null, source: 'Project dates' });
    expect(end).toEqual({ type: 'end', level: 'month', date: null, end: null, fromMonth: '2027-01', toMonth: '2027-01', projectId: 'prj_alpha', refType: 'projects', refId: 'prj_alpha', label: 'Alpha Upgrade · ends', detail: null, source: 'Calculated finish' });
    expect(betaEnd).toMatchObject({ fromMonth: '2027-01', source: 'Calculated finish' });
    expect(holiday).toEqual({ type: 'window', level: 'day', date: '2027-02-15', end: '2027-02-15', fromMonth: '2027-02', toMonth: '2027-02', projectId: null, projectIds: [], refType: 'events', refId: 'evt_holiday', label: 'Presidents Day', detail: null, source: 'Calendar' });
    // a resolved dependency with a need-by date gives no ask ("Vendor quote")
    expect(items.some((item) => item.label.includes('Vendor quote'))).toBe(false);

    // the same window with the dependency removed: the calendar freeze is emitted by the calendar, with the event's own projectIds
    const calendarOnly = { ...snapshot, dependencies: snapshot.dependencies.filter((d) => d.type !== 'event') } as CalcSnapshot;
    const calendarItems = extractEvents(calendarOnly, TODAY, window).filter((item) => item.type === 'window');
    expect(calendarItems.map((item) => item.refId)).toEqual(['evt_holiday', 'evt_freeze']); // sorted by (start, finish, name, id)
    expect(calendarItems[1]).toMatchObject({ projectIds: ['prj_alpha', 'prj_beta'], refType: 'events', source: 'Calendar' });

    // the multiset key (type, label, date, end) of BR-EVENTS-4 is unique here, and a month outside the window gives no start or end item
    const narrow = computeWindow(TODAY, settings, { fromMonth: '2027-08', toMonth: '2027-09' });
    expect(extractEvents(snapshot, TODAY, narrow).filter((item) => item.type === 'start' || item.type === 'end')).toEqual([]);

    // membership helpers (BR-EVENTS-3)
    expect(eventsOnDay(items, '2027-03-03').map((item) => item.label)).toEqual(['Change freeze']);
    expect(eventsOnDay(items, '2027-01-29').map((item) => item.refId)).toEqual(['mil_1', 'mil_u']);
    expect(eventsOnDay(items, '2027-02-15').map((item) => item.label)).toEqual(['Presidents Day']);
    expect(eventsInMonth(items, monthIndex('2027-01-01')).map((item) => item.type)).toEqual(['milestone', 'milestone', 'ask', 'end', 'start', 'end']); // Beta starts and ends in January
    expect(evInRange(win, '2027-02', '2027-03')).toBe(true);
    expect(evInRange(win, '2027-04', '2027-05')).toBe(false);
    expect(evInRange({ ...win, date: '2027-01-30', end: '2027-03-02' } as PlanEvent, monthIndex('2027-02-01'), monthIndex('2027-02-01'))).toBe(true); // spans the months of date..end
    expect(evInRange(start, monthIndex('2026-12-01'), monthIndex('2026-12-01'))).toBe(true); // a month-level item reads fromMonth..toMonth

    // the view (BR-GEN-11): a hidden project's items vanish and its id leaves every projectIds; a window left with no project is dropped
    const hidden = extractEvents(snapshot, TODAY, window, { hiddenProjectIds: ['prj_alpha'] });
    expect(hidden.some((item) => item.projectId === 'prj_alpha')).toBe(false);
    expect(hidden.find((item) => item.label === 'Change freeze')).toBeUndefined();
    expect(JSON.stringify(hidden)).not.toContain('prj_alpha');
    const filtered = extractEvents(calendarOnly, TODAY, window, { projectIds: ['prj_beta'] });
    expect(filtered.filter((item) => item.type === 'window').map((item) => item.refId)).toEqual(['evt_holiday', 'evt_freeze']);
  });
});
