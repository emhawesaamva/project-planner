// R3-COMFORT (OWN-D142, P06-AC-13's card): what the hover card and the People control say. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { CARD_PEOPLE, cardContent, endLine, peopleCount } from './barCard.ts';
import { sayLoad } from '../project/statusInfo.ts';
import type { RoadmapProject } from './gantt.ts';

const SCHEDULE = { start: '2027-02-01', finish: '2027-02-24', finishSource: 'calculated', state: 'scheduled', missing: [], sizeDays: 10, remainingDays: 4, sizeBand: 'S', durationWorkingDays: 18 };
const milestone = (id: string, number: number, extra: Record<string, unknown>) => ({ id, number, name: `M${number}`, date: null, plannedDate: null, status: 'upcoming', state: 'open', ...extra });
const person = (name: string, allocationPercent: number | null, kind = 'team') => ({ personId: `per_${name}`, name, kind, allocationPercent });
function project(extra: Record<string, unknown> = {}, schedule: Record<string, unknown> = {}): RoadmapProject {
  return {
    key: 'alpha', displayName: 'Alpha', title: 'Alpha', type: 'work', lifecycle: 'active', health: 'at-risk', rank: 3, people: [], milestones: [], dependencies: [], deadlines: [],
    notes: [{ text: 'A note' }], schedule: { ...SCHEDULE, ...schedule }, ...extra,
  } as unknown as RoadmapProject;
}
const CONTEXT = { units: 'days', hoursPerDay: 7.5, today: '2026-12-04' } as const;
const values = (one: RoadmapProject, key: string) => cardContent(one, CONTEXT).facts.find((fact) => fact.key === key)?.values;

describe('the hover card of a bar (UI-718)', () => {
  it('OWN-D142 [unit] says the title, status and health, dates with the tag of the End date, working days, Scope, people, next milestone and open dependencies, and nothing else: no rank, no note', () => {
    const full = project({
      people: [person('Avery', 50), person('Devon', null), person('Riley', 20, 'stakeholder')],
      milestones: [milestone('a', 1, { date: '2027-02-17' })],
      dependencies: [{ status: 'open' }, { status: 'resolved' }, { status: 'open' }],
    });
    expect(cardContent(full, CONTEXT)).toEqual({
      title: 'Alpha', status: 'Active, At risk',
      facts: [
        { key: 'start', label: 'Start', values: ['Mon 2/1/27'] },
        { key: 'end', label: 'End date', values: ['Wed 2/24/27 (calculated)'] },
        { key: 'days', label: 'Working days', values: ['18'] },
        { key: 'scope', label: 'Scope', values: ['10 days, 4 remaining (S)'] },
        { key: 'people', label: 'People', values: ['Avery 50%', 'Devon no allocation', 'Riley stakeholder'] },
        { key: 'next', label: 'Next milestone', values: ['M1, 2/17/27'] },
        { key: 'dependencies', label: 'Open dependencies', values: ['2'] },
      ],
    });
  });

  it('OWN-D142 [unit] the next milestone is the earliest one that is not done and has a date, entered or calculated; a late one says so', () => {
    const list = [milestone('a', 1, { date: '2026-11-01', status: 'done', state: 'done' }), milestone('b', 2, { date: '2027-03-01' }), milestone('c', 3, {}), milestone('d', 4, { plannedDate: '2027-02-10' })];
    expect(values(project({ milestones: list }), 'next')?.[0]).toMatch(/^M4, .*2\/10\/27/);
    expect(values(project({ milestones: list }), 'next')?.[0]?.toLowerCase()).toContain('calculated');
    expect(values(project({ milestones: [milestone('e', 5, { date: '2026-12-01', state: 'late' })] }), 'next')).toEqual(['M5, 12/1/26, late by 3 days']);
    expect(values(project({ milestones: [list[0], list[2]] }), 'next')).toEqual(['None']);
  });

  it('OWN-D142 [unit] a project without a schedule says what is missing, one past the horizon says so, an event has no Scope; hours follow the preference', () => {
    const none = project({}, { state: 'unscheduled', missing: ['start', 'allocation'], sizeDays: null });
    expect([values(none, 'start'), values(none, 'end'), values(none, 'scope'), values(none, 'days'), values(none, 'people')]).toEqual([['No start date'], ['No schedule: missing start, people'], ['not sized'], undefined, ['No one yet']]);
    expect(values(project({}, { state: 'beyond-horizon', finish: null }), 'end')).toEqual(['Beyond the planning horizon']);
    expect(values(project({ type: 'event' }, { finishSource: 'entered' }), 'scope')).toBeUndefined();
    expect(cardContent(project(), { ...CONTEXT, units: 'hours' }).facts.find((fact) => fact.key === 'scope')?.values).toEqual(['75 hours, 30 remaining (S)']);
  });

  it('OWN-D142 [unit] many people are cut to a number that fits, and the rest are counted', () => {
    const people = Array.from({ length: CARD_PEOPLE + 3 }, (_, i) => person(`P${i}`, 10));
    expect(values(project({ people }), 'people')).toHaveLength(CARD_PEOPLE + 1);
    expect(values(project({ people }), 'people')?.at(-1)).toBe('and 3 more');
  });
});

describe('the People control and its panel', () => {
  it('OWN-D142 [unit] counts each person once, and says the End date with its tag', () => {
    expect([peopleCount({ people: [] }), peopleCount(project({ people: [person('Avery', 50), person('Avery', 65)] })), peopleCount(project({ people: [person('Avery', 50), person('Blake', null)] }))]).toEqual(['No people', '1 person', '2 people']);
    expect(endLine(project())).toBe('End date 2/24/27 (calculated)');
    expect(endLine(project({}, { state: 'unscheduled', missing: ['size'] }))).toBe('No schedule: missing scope');
  });

  it('OWN-D142 [unit] the load of the preview is the server’s, without its full stop (the line adds one); nothing when the server sent no impact', () => {
    const cells = [{ personId: 'p', name: 'Avery', ym: '2026-12', before: 50, after: 100 }];
    expect(sayLoad({ impact: { load: { changedCells: cells } } } as never)).toEqual(['Load changes: Avery, Dec 2026: 50% → 100%']);
    const said = (...of: [string, string, number, number][]) => sayLoad({ impact: { load: { changedCells: of.map(([name, ym, before, after]) => ({ personId: name, name, ym, before, after })) } } } as never);
    expect(said(['Avery', '2027-01', 52.63, 30], ['Avery', '2027-02', 0, 15])).toEqual(['Load changes: Avery, Jan to Feb 2027, most in Jan: 52.6% → 30%']); // OWN-D165: a shared year is said once
    expect(said(['Avery', '2026-12', 50, 100], ['Avery', '2027-01', 6, 0], ['Blake', '2026-12', 0, 50])).toEqual(['Load changes: Avery, Dec 2026 to Jan 2027, most in Dec 2026: 50% → 100%; Blake, Dec 2026: 0% → 50%']);
    expect(said(...Array.from({ length: 7 }, (_, i): [string, string, number, number] => [`P${i}`, '2026-12', 0, 10]))[0]).toMatch(/and 2 more$/);
    expect(said()).toEqual(['No load changes']);
    expect(sayLoad({ impact: null } as never)).toEqual([]);
  });
});
