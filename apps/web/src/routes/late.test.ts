// UC-36: one wording for a late milestone on the Roadmap and the project page. OWN-D116: the shorter one that starts a card's item.
import { describe, expect, it } from 'vitest';
import { PAST_NOT_DONE, lateByText, lateFirst, lateMilestoneIds, lateStatus, upperFirst } from './late.ts';
import { milestoneName } from './roadmap/gantt.ts';
import type { NameContext, RoadmapMilestone } from './roadmap/gantt.ts';

const TODAY = '2026-12-04';
// the engine's note for a dated milestone that has passed and is not done, as `plan.project` sends it
const notes = [
  { code: PAST_NOT_DONE, milestoneId: 'm2', projectId: 'p', text: 'Alpha milestone 2 (Go-live): dated 2026-12-01, which has passed, and not marked done' },
  { code: 'milestone.on_weekend', milestoneId: 'm3', projectId: 'p', text: 'x' },
  { code: 'finish.work_done_not_closed', milestoneId: null, projectId: 'p', text: 'y' },
];

describe('UC-36 a past-due milestone reads the same on every screen', () => {
  it('UC-36-AC-01 [unit] the Roadmap mark and the project page Status cell use the same words, and the card the same days (OWN-D116)', () => {
    const late = lateMilestoneIds(notes);
    const milestone = { id: 'm2', date: '2026-12-01', status: 'upcoming' };
    const roadmap = milestoneName({ id: 'm2', milestoneId: 'm2', number: 2, name: 'Go-live', date: '2026-12-01', plannedDate: null, state: 'late', status: 'upcoming', statusLabel: 'Upcoming', taskIds: [], version: 1, x: 1 } as RoadmapMilestone, { today: TODAY, people: new Map(), goals: new Map() } as NameContext);
    const status = lateStatus(milestone, late, TODAY);
    const page = upperFirst(lateStatus(milestone, late, TODAY) ?? ''); // the project page starts the Status cell with it
    expect(roadmap).toBe('Milestone 2, Go-live, 12/1/26, late by 3 days');
    expect(status).toBe('late by 3 days');
    expect(lateFirst(milestone, late, TODAY)).toBe('Late 3 days'); // before the name on the card
    expect(page).toBe('Late by 3 days');
    expect(roadmap.endsWith(status ?? 'x')).toBe(true);
    expect(notes[0]?.text).toContain('has passed, and not marked done'); // the Schedule notes say the same thing in the engine's sentence
  });
  it('UC-36-AC-01 [unit] the server decides which milestones are late: only those its note names, never a done or undated one', () => {
    const late = lateMilestoneIds(notes);
    expect([...late]).toEqual(['m2']);
    expect(lateStatus({ id: 'm3', date: '2026-12-01', status: 'upcoming' }, late, TODAY)).toBeNull(); // another note, not late
    expect(lateStatus({ id: 'm2', date: '2026-12-01', status: 'done' }, late, TODAY)).toBeNull();
    expect(lateStatus({ id: 'm2', date: null, status: 'upcoming' }, late, TODAY)).toBeNull();
    expect(lateStatus({ id: 'm2', date: '2026-12-01', status: 'upcoming' }, late, null)).toBeNull(); // today not known yet
    expect(lateStatus({ id: 'm2', date: '2026-12-04', status: 'upcoming' }, late, TODAY)).toBeNull(); // never "late by 0 days"
    expect(lateMilestoneIds(undefined).size).toBe(0);
  });
  it('UC-36-AC-01 [unit] one day is "1 day"; the count moves with the server today', () => {
    expect(lateByText('2026-12-03', TODAY)).toBe('late by 1 day');
    expect(lateByText('2026-11-27', TODAY)).toBe('late by 7 days');
    expect(lateByText('2026-11-27', '2026-12-05')).toBe('late by 8 days');
  });
  it('OWN-D116 [unit] on a card the warning is "Late N days", "Late 1 day" for one, and only for a milestone that is late', () => {
    const late = lateMilestoneIds(notes);
    expect(lateFirst({ id: 'm2', date: '2026-11-09', status: 'upcoming' }, late, TODAY)).toBe('Late 25 days');
    expect(lateFirst({ id: 'm2', date: '2026-12-03', status: 'upcoming' }, late, TODAY)).toBe('Late 1 day');
    expect(lateFirst({ id: 'm2', date: '2026-12-04', status: 'upcoming' }, late, TODAY)).toBeNull();
    expect(lateFirst({ id: 'm2', date: '2026-11-09', status: 'done' }, late, TODAY)).toBeNull();
    expect(lateFirst({ id: 'm3', date: '2026-11-09', status: 'upcoming' }, late, TODAY)).toBeNull();
    expect(lateFirst({ id: 'm2', date: '2026-11-09', status: 'upcoming' }, late, null)).toBeNull();
  });
});
