import { describe, expect, it } from 'vitest';
import { isHex, nextMilestoneText, projectCountText, scopeText, visibleGoals } from './cards.ts';
import type { GoalCard } from './cards.ts';

describe('goals module (UI-555)', () => {
  it('shows scope in days or in hours by the display preference', () => {
    expect(scopeText(1, { units: 'days', hoursPerDay: 7.5 })).toBe('1 day');
    expect(scopeText(12, { units: 'days', hoursPerDay: 7.5 })).toBe('12 days');
    expect(scopeText(2, { units: 'hours', hoursPerDay: 7.5 })).toBe('15 hours');
  });
  it('accepts a stored goal colour only as plain hex', () => {
    expect(isHex('#2a78d6')).toBe(true);
    expect(isHex('red')).toBe(false);
    expect(isHex('#2a78d6;background:url(x)')).toBe(false);
    expect(isHex(null)).toBe(false);
  });
  it('hides archived goals until asked', () => {
    const goals = [{ goalId: 'a', archived: false }, { goalId: 'b', archived: true }] as GoalCard[];
    expect(visibleGoals(goals, false).map((g) => g.goalId)).toEqual(['a']);
    expect(visibleGoals(goals, true).map((g) => g.goalId)).toEqual(['a', 'b']);
  });
  it('words the project count', () => {
    expect(projectCountText(1)).toBe('1 project');
    expect(projectCountText(0)).toBe('0 projects');
  });
  it('OWN-D28 [unit] writes the next milestone date as M/D/YY', () => {
    expect(nextMilestoneText({ nextMilestone: { name: 'Go-live', date: '2027-02-22' } } as GoalCard, '2026-12-04')).toBe('Go-live, 2/22/27');
    expect(nextMilestoneText({ nextMilestone: { name: 'Go-live', date: '2027-02-22', calculated: true } } as GoalCard, '2026-12-04')).toBe('Go-live, Calculated 2/22/27'); // OWN-D80
    expect(nextMilestoneText({ nextMilestone: null } as GoalCard, '2026-12-04')).toBe('None');
  });
  it('OWN-D178-AC-01 [unit] a next milestone whose date has passed says so in the words of the Home card (UC-36)', () => {
    const card = (date: string) => ({ nextMilestone: { milestoneId: 'm1', name: 'Design agreed', date, calculated: false } }) as GoalCard;
    expect(nextMilestoneText(card('2026-12-02'), '2026-12-07')).toBe('Late 5 days · Design agreed, 12/2/26');
    expect(nextMilestoneText(card('2026-12-02'), '2026-12-03')).toBe('Late 1 day · Design agreed, 12/2/26');
    expect(nextMilestoneText(card('2026-12-02'), '2026-12-02')).toBe('Design agreed, 12/2/26'); // today is not late
    expect(nextMilestoneText(card('2026-12-02'), undefined)).toBe('Design agreed, 12/2/26'); // today not known yet
  });
});
