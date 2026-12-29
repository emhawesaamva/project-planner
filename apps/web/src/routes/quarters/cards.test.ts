import { describe, expect, it } from 'vitest';
import { cardSlug, datesText, liveWindow, noScheduleText, noStartHeading, parseWindow, projectsHeading, selectedSpan, shiftMonth, spanRange, moveRange } from './cards.ts';

describe('quarters module (UI-540)', () => {
  it('names the card test id with the four-digit fiscal year', () => {
    expect(cardSlug('Q1 FY2027')).toBe('Q1-FY2027');
  });
  it('shifts months across a year end both ways', () => {
    expect(shiftMonth('2026-10', 3)).toBe('2027-01');
    expect(shiftMonth('2027-01', -3)).toBe('2026-10');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
  it('moves and resizes a range by whole quarters', () => {
    expect(moveRange({ from: '2026-10', to: '2027-09' }, 1)).toEqual({ from: '2027-01', to: '2027-12' });
    expect(spanRange({ from: '2026-10', to: '2027-12' }, 4)).toEqual({ from: '2026-10', to: '2027-09' });
    expect(selectedSpan({ from: '2026-10', to: '2027-09' })).toBe(4);
    expect(selectedSpan({ from: '2026-10', to: '2028-03' })).toBe(6);
    expect(selectedSpan({ from: '2026-10', to: '2027-01' })).toBeNull();
    expect(selectedSpan(null)).toBeNull();
  });
  it('accepts a range only when both months are valid and ordered', () => {
    expect(parseWindow('2026-10', '2027-09')).toEqual({ from: '2026-10', to: '2027-09' });
    expect(parseWindow('2026-10', null)).toBeNull();
    expect(parseWindow('2027-13', '2027-14')).toBeNull();
    expect(parseWindow('2027-09', '2026-10')).toBeNull();
  });
  it('words the heading in the singular for one project', () => {
    expect(projectsHeading(1)).toBe('1 project in progress'); // OWN-D42
    expect(projectsHeading(5)).toBe('5 projects in progress');
  });
  it('OWN-D75 [unit] a project that cannot be scheduled shows "No schedule" and what is missing, never the stand-in dates (P4)', () => {
    const project = (missing: string[]) => ({ schedule: { start: '2026-12-04', finish: '2026-12-22', state: 'unscheduled', missing } }) as never;
    expect(datesText(project(['start', 'size']))).toBe('No schedule: missing start, scope');
    expect(datesText(project(['allocation']))).toBe('12/4/26 · No schedule: missing people'); // the start is real, the finish is not
    expect(noScheduleText([])).toBe('No schedule');
    expect([noStartHeading(1), noStartHeading(2)]).toEqual(['1 project with no start date', '2 projects with no start date']);
  });
  it('OWN-D28 [unit] writes a project\'s dates as M/D/YY (OWN-D53: the quarter items are no longer shown)', () => {
    const project = (start: string, finish: string | null) => ({ schedule: { start, finish, state: finish === null ? 'beyond-horizon' : 'scheduled', missing: [] } }) as never;
    expect(datesText(project('2027-02-01', '2027-02-12'))).toBe('2/1/27 to 2/12/27');
    expect(datesText(project('2027-02-01', '2027-02-01'))).toBe('2/1/27');
    expect(datesText(project('2027-02-01', null))).toBe('2/1/27 to beyond the window');
  });
});

describe('UC-42 a pan starts from the live URL', () => {
  const covered = { from: '2026-10', to: '2027-09' }; // the answer on screen (the default window)
  it('UC-42-AC-01 [unit] two clicks on an arrow before the first has rendered move two quarters', () => {
    // click 1: the URL names no range, so the pan starts from the months on screen
    const first = moveRange(liveWindow('', covered) as { from: string; to: string }, 1);
    expect(first).toEqual({ from: '2027-01', to: '2027-12' });
    // click 2, 50 ms later: the screen still shows the old answer (`covered`), the live URL already holds the first step
    const second = moveRange(liveWindow(`?from=${first.from}&to=${first.to}`, covered) as { from: string; to: string }, 1);
    expect(second).toEqual({ from: '2027-04', to: '2028-03' });
    // from the render's range the second click would have repeated the first step
    expect(moveRange(covered, 1)).toEqual(first);
  });
  it('UC-42-AC-01 [unit] the other parameters of the URL do not matter, and a range that is not valid falls back to the months on screen', () => {
    expect(liveWindow('?goal=g1&from=2027-01&to=2027-12&q=x', covered)).toEqual({ from: '2027-01', to: '2027-12' });
    expect(liveWindow('?from=2027-12&to=2027-01', covered)).toEqual(covered);
    expect(liveWindow('?from=x', null)).toBeNull();
  });
});
