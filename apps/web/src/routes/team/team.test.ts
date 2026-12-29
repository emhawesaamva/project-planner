import { describe, expect, it } from 'vitest';
import { emailNote, personOperation, personPatch, personValues, withoutEmail } from './personForm.ts';
import { capacityChanges, capacityText, capacityTodayText, companyText, kindText, statusText } from './team.ts';

describe('A person made a planned hire (OWN-D165)', () => {
  const person = (email: string | null | undefined) => ({ id: 'per_1', version: 2, name: 'Sam Sample', kind: 'team', company: null, active: true, email }) as never as Parameters<typeof personPatch>[0] & { id: string; version: number; email: string | null };
  const as = (kind: string, email: string | null | undefined) => withoutEmail(person(email), personPatch(person(email), { ...personValues(person(email)), kind }));
  it('OWN-D165 [unit] removes the stored e-mail in the same patch and in its dry run, and says so without the address', () => {
    expect(as('placeholder', 'sam@example.test')).toEqual({ kind: 'placeholder', email: null });
    expect(personOperation(person('sam@example.test'), as('placeholder', 'sam@example.test'))?.[0]).toMatchObject({ data: { kind: 'placeholder', email: null } });
    expect(emailNote(person('sam@example.test'), 'placeholder')).toBe('A planned hire has no e-mail address. Saving removes the one stored for this person.');
  });
  it('OWN-D165 [unit] leaves the e-mail alone for any other kind, and says nothing when none is stored', () => {
    expect(as('consultant', 'sam@example.test')).toEqual({ kind: 'consultant' });
    expect(emailNote(person('sam@example.test'), 'consultant')).toBeNull();
    for (const none of [null, undefined]) {
      expect(as('placeholder', none)).toEqual({ kind: 'placeholder' });
      expect(emailNote(person(none), 'placeholder')).toBeNull();
    }
  });
});

// OWN-D54 (2026-12-20): the Team screen's row texts (read-only; editing is a later phase).
describe('Team screen (OWN-D54)', () => {
  it('OWN-D59 writes the company, or a dash when it is not set', () => {
    expect(companyText({ company: 'Example Corp' } as never)).toBe('Example Corp');
    expect(companyText({ company: null } as never)).toBe('—');
    expect(companyText({ company: '  ' } as never)).toBe('—');
  });

  it('writes the kind and status of a person in the screen words', () => {
    expect(['team', 'placeholder', 'stakeholder', 'consultant', 'project-manager'].map((kind) => kindText({ kind } as never))).toEqual(['Team member', 'Planned hire', 'Stakeholder', 'Consultant', 'Project manager']); // OWN-D73
    expect(statusText({ active: true } as never)).toBe('Active');
    expect(statusText({ active: false } as never)).toBe('Inactive');
  });

  it('writes the capacity today: a percentage, 0 as not available, and an unset capacity as counted 100%', () => {
    expect(capacityTodayText({ capacityNow: 60 } as never)).toBe('60%');
    expect(capacityTodayText({ capacityNow: 87.5 } as never)).toBe('87.5%');
    expect(capacityTodayText({ capacityNow: 0 } as never)).toBe('0% (not available)');
    expect(capacityTodayText({ capacityNow: null } as never)).toBe('Not set (counted as 100%)');
    expect(capacityTodayText({ kind: 'stakeholder', capacityNow: null } as never)).toBe('None'); // OWN-D122
    expect(capacityTodayText({} as never)).toBe('Not set (counted as 100%)');
    expect(capacityText(100)).toBe('100%');
  });

  it('lists the capacity changes in date order, the undated row first, each with its note', () => {
    expect(capacityChanges([
      { from: '2027-03-01', percent: 0, note: 'Leaves the team' },
      { from: null, percent: 80, note: null },
      { from: '2027-01-04', percent: null, note: null },
    ])).toEqual(['From start: 80%', 'From 1/4/27: Not set (counted as 100%)', 'From 3/1/27: 0% (not available) — Leaves the team']);
    expect(capacityChanges([])).toEqual([]);
  });
});
