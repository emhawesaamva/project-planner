// UI-804, R1BF-5 follow-up: days of work show at most 2 decimals, a project's Scope on Projects and Roadmap at most 1.
import { describe, expect, it } from 'vitest';
import { fmtDays, fmtDays1 } from './days.ts';
import { scopeText as goalScope } from './goals/cards.ts';
import { effort } from './project/project.ts';
import { remainingText, scopeText as projectsScope } from './projects/projects.ts';
import { scopeDays } from './roadmap/gantt.ts';

const DAYS = { units: 'days', hoursPerDay: 7.5 } as const;

describe('days formatting (UI-804)', () => {
  it('fmtDays keeps 2 decimals, trimmed; fmtDays1 keeps 1', () => {
    expect([12.3456, 11.25, 2, 0.5, 0.004, 1234.567].map(fmtDays)).toEqual(['12.35', '11.25', '2', '0.5', '0', '1234.57']);
    expect([12.96, 12.94, 10, 0.04, 0.25].map(fmtDays1)).toEqual(['13', '12.9', '10', '0', '0.3']);
  });

  it('Projects Scope and Remaining use 1 decimal; stored values keep 3', () => {
    const row = { type: 'work', schedule: { sizeDays: 12.875, remainingDays: 3.333, sizeBand: 'S' } } as unknown as Parameters<typeof projectsScope>[0];
    expect(projectsScope(row, DAYS)).toBe('12.9 d S');
    expect(remainingText(row, DAYS)).toBe('3.3 d');
    expect(scopeDays(12.875)).toBe('12.9');
  });

  it('Goals and the Project page use 2 decimals', () => {
    expect(goalScope(12.875, DAYS)).toBe('12.88 days');
    expect(goalScope(1, DAYS)).toBe('1 day');
    expect(effort(12.875, DAYS)).toBe('12.88 d');
  });
});
