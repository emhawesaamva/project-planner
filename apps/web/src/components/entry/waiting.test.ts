// OWN-D150 (b): the warning that other projects wait on what a change moves.
import { describe, expect, it } from 'vitest';
import { WAITING_NAMED, waitingText } from './preview.ts';
import type { WaitingChange } from './preview.ts';

const change = (over: Partial<WaitingChange> = {}): WaitingChange => ({
  dependencyId: 'dep_1', projectId: 'prj_b', projectKey: 'beta', projectName: 'Beta Migration', title: 'Needs the design', waitsOn: 'Alpha Upgrade milestone 1',
  dateBefore: '2027-01-15', dateAfter: '2027-01-25', needBy: '2027-01-20', ...over,
});

describe('waitingText', () => {
  it('OWN-D150-AC-05 [unit] names who waits, on what, the day before and after and the day it is needed; nothing when nobody waits', () => {
    expect(waitingText(undefined)).toBe('');
    expect(waitingText([])).toBe('');
    expect(waitingText([change()])).toBe('Waiting projects get it later: "Beta Migration" waits on Alpha Upgrade milestone 1, 1/15/27 → 1/25/27 (needed by 1/20/27).');
    expect(waitingText([change({ waitsOn: 'Alpha Upgrade', needBy: null, dateBefore: '2027-01-29', dateAfter: '2027-02-05' })])).toBe('Waiting projects get it later: "Beta Migration" waits on Alpha Upgrade, 1/29/27 → 2/5/27.');
  });
  it('OWN-D150-AC-05 [unit] more than three are counted, not listed', () => {
    const many = Array.from({ length: WAITING_NAMED + 2 }, (_, i) => change({ dependencyId: `dep_${i}`, projectName: `Gamma ${i}`, needBy: null }));
    expect(waitingText(many)).toBe('Waiting projects get it later: "Gamma 0" waits on Alpha Upgrade milestone 1, 1/15/27 → 1/25/27; "Gamma 1" waits on Alpha Upgrade milestone 1, 1/15/27 → 1/25/27; "Gamma 2" waits on Alpha Upgrade milestone 1, 1/15/27 → 1/25/27; and 2 more.');
  });
});
