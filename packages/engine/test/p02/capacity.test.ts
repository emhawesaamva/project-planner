import { describe, expect, it } from 'vitest';
import { capacityAt, capacityOrFull } from '../../src/index.ts';
import { sortCapacity } from '../../src/internal.ts';

// The `plan` fixture's people (QA-206), availability as stored percentages
const AVERY = { capacity: [{ from: null, percent: 80 }] };
const CASEY = { capacity: [{ from: null, percent: 70 }, { from: '2027-03-01', percent: 90 }] };
const DEVON = { capacity: [{ from: null, percent: null }] };
const NEW_HIRE = { capacity: [{ from: '2027-03-01', percent: 100 }] };

describe('BR-CAPACITY', () => {
  it('P02-AC-05 [unit] BR-CAPACITY goldens on the plan people: Avery 0.8 on every day; Casey 0.7 then 0.9; Devon not set; New Hire not set then 1.0; capacityOrFull falls back to 1; a later null row overrides an earlier number', () => {
    for (const day of ['2026-12-04', '2027-02-26', '2027-11-30']) expect(capacityAt(AVERY, day)).toBe(0.8);
    expect(capacityAt(CASEY, '2027-02-28')).toBe(0.7);
    expect(capacityAt(CASEY, '2027-03-01')).toBe(0.9);
    expect(capacityAt(DEVON, '2026-12-04')).toBeNull();
    expect(capacityAt(NEW_HIRE, '2027-02-28')).toBeNull();
    expect(capacityAt(NEW_HIRE, '2027-03-01')).toBe(1);
    expect(capacityOrFull(DEVON, '2026-12-04')).toBe(1);
    expect(capacityOrFull(NEW_HIRE, '2027-02-28')).toBe(1);
    expect(capacityOrFull(AVERY, '2027-02-01')).toBe(0.8);
    expect(capacityAt({ capacity: [] }, '2027-01-01')).toBeNull();
    // a later null row overrides an earlier number (legacy behaviour)
    const overridden = { capacity: [{ from: null, percent: 60 }, { from: '2026-07-01', percent: null }] };
    expect(capacityAt(overridden, '2026-06-30')).toBe(0.6);
    expect(capacityAt(overridden, '2026-07-02')).toBeNull();
    // the worked examples of Part 4: Avery 60 then 90 from 2026-07-01; Devon from 2027-01-04; Blake 80 then 100 from 2027-02-15
    const avery = { capacity: [{ from: null, percent: 60 }, { from: '2026-07-01', percent: 90 }] };
    expect(capacityAt(avery, '2026-06-30')).toBe(0.6);
    expect(capacityAt(avery, '2026-07-01')).toBe(0.9);
    const devon = { capacity: [{ from: '2027-01-04', percent: 90 }] };
    expect(capacityAt(devon, '2026-12-31')).toBeNull();
    expect(capacityAt(devon, '2027-01-04')).toBe(0.9);
    const blake = { capacity: [{ from: null, percent: 80 }, { from: '2027-02-15', percent: 100 }] };
    expect(capacityAt(blake, '2027-02-12')).toBe(0.8);
    expect(capacityAt(blake, '2027-02-15')).toBe(1);
    // rows given out of order are read in DM-140 order (null first, then by date)
    expect(sortCapacity([{ from: '2027-03-01' }, { from: null }, { from: '2026-01-01' }]).map((row) => row.from)).toEqual([null, '2026-01-01', '2027-03-01']);
    expect(capacityAt({ capacity: [{ from: '2027-03-01', percent: 90 }, { from: null, percent: 70 }] }, '2027-03-02')).toBe(0.9);
  });
});
