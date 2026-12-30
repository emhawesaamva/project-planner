// R4-HANDOVER (OWN-D156): the operations of a hand-over on one project and the words of its dialog. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { handedOverSaid, handoverPlan, moveLines, overLine, receiverOptions, refusalText, resultLines, stakeholderLine } from './handover.ts';
import type { HandoverPerson, HandoverSource } from './handover.ts';

const row = (id: string, personId: string, allocationPercent: number | null, role: string | null = null, version = 1) => ({ id, personId, allocationPercent, role, version });
const dep = (id: string, ownerId: string | null, status: 'open' | 'resolved' | 'conflict' | 'superseded' = 'open', title = `Dependency ${id}`) => ({ id, version: 3, title, ownerId, status });
const names = { leaver: 'Avery', receiver: 'Casey', leaverKind: 'team', receiverKind: 'team' };

describe('the change set of a hand-over on one project', () => {
  it('OWN-D156-AC-01 [unit] the receiver is not on the project: the leaver\'s row becomes theirs, with its allocation and role, and the open dependencies get the new owner', () => {
    const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 50, 'Lead', 4), row('asg_b', 'per_b', 30)], dependencies: [dep('dep_1', 'per_a'), dep('dep_2', 'per_b'), dep('dep_3', 'per_a', 'conflict'), dep('dep_4', 'per_a', 'resolved'), dep('dep_5', null)] };
    const plan = handoverPlan(source, 'per_a', 'per_c');
    expect(plan?.operations).toEqual([
      { op: 'update', entity: 'assignments', id: 'asg_a', expectedVersion: 4, data: { personId: 'per_c' } },
      { op: 'update', entity: 'dependencies', id: 'dep_1', expectedVersion: 3, data: { ownerId: 'per_c' } },
      { op: 'update', entity: 'dependencies', id: 'dep_3', expectedVersion: 3, data: { ownerId: 'per_c' } },
    ]);
    expect(plan).toMatchObject({ merged: false, kept: 1, allocation: { leaver: 50, receiver: null, sum: 50, after: 50, capped: false }, role: { after: 'Lead', from: 'leaver', dropped: null } });
    expect(plan?.dependencies.map((one) => one.id)).toEqual(['dep_1', 'dep_3']);
  });

  it('OWN-D156-AC-01 [unit] the receiver is on the project: the leaver\'s row is deleted and the allocations are added up', () => {
    const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 50, 'Lead', 4), row('asg_b', 'per_b', 30, null, 7)], dependencies: [dep('dep_1', 'per_a')] };
    const plan = handoverPlan(source, 'per_a', 'per_b');
    expect(plan?.operations).toEqual([
      { op: 'delete', entity: 'assignments', id: 'asg_a', expectedVersion: 4 },
      { op: 'update', entity: 'assignments', id: 'asg_b', expectedVersion: 7, data: { allocationPercent: 80, role: 'Lead' } },
      { op: 'update', entity: 'dependencies', id: 'dep_1', expectedVersion: 3, data: { ownerId: 'per_b' } },
    ]);
    expect(plan).toMatchObject({ merged: true, allocation: { leaver: 50, receiver: 30, sum: 80, after: 80, capped: false }, role: { after: 'Lead', from: 'leaver' } });
  });

  it('OWN-D176-AC-08 [unit] a role that the receiver takes over is sent without the characters that nobody sees and the server refuses', () => {
    const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 50, 'Lead\u0085', 4), row('asg_b', 'per_b', 30, null, 7)], dependencies: [] };
    expect(handoverPlan(source, 'per_a', 'per_b')?.operations[1]).toMatchObject({ data: { allocationPercent: 80, role: 'Lead' } });
    // owner 2026-12-30: and the dialog says so, only when the role is sent
    const cut = 'Hidden characters that cannot be saved are left out of the role. Every character you can see stays.';
    expect(handoverPlan(source, 'per_a', 'per_b')?.cut).toBe(cut);
    const role = (text: string, theirs: string | null = null): HandoverSource => ({ assignments: [row('asg_a', 'per_a', 50, text), row('asg_b', 'per_b', 30, theirs)], dependencies: [] });
    expect(handoverPlan(role('\u202eLead\u202c'), 'per_a', 'per_b')?.cut).toBe(cut); // the server takes an override out of a single line
    expect(handoverPlan(role('Lead'), 'per_a', 'per_b')?.cut).toBeNull();
    expect(handoverPlan(role('Lead\u0085', 'Tester'), 'per_a', 'per_b')?.cut).toBeNull(); // the receiver keeps their own
    expect(handoverPlan(source, 'per_a', 'per_c')?.cut).toBeNull(); // the row goes over as it is
  });

  it('OWN-D156-AC-01 [unit] the sum is capped at 100%, and the receiver keeps a role of their own', () => {
    const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 60, 'Lead'), row('asg_b', 'per_b', 70, 'Developer', 2)], dependencies: [] };
    const plan = handoverPlan(source, 'per_a', 'per_b');
    expect(plan?.operations).toEqual([
      { op: 'delete', entity: 'assignments', id: 'asg_a', expectedVersion: 1 },
      { op: 'update', entity: 'assignments', id: 'asg_b', expectedVersion: 2, data: { allocationPercent: 100 } },
    ]);
    expect(plan).toMatchObject({ allocation: { sum: 130, after: 100, capped: true }, role: { after: 'Developer', from: 'receiver', dropped: 'Lead' } });
  });

  it('OWN-D156-AC-01 [unit] no allocation on either side stays none; a missing one counts as nothing; a receiver whose row needs no change gets no update', () => {
    expect(handoverPlan({ assignments: [row('asg_a', 'per_a', null), row('asg_b', 'per_b', null)], dependencies: [] }, 'per_a', 'per_b')).toMatchObject({
      operations: [{ op: 'delete', entity: 'assignments', id: 'asg_a', expectedVersion: 1 }], allocation: { sum: null, after: null }, role: { from: 'none', after: null },
    });
    expect(handoverPlan({ assignments: [row('asg_a', 'per_a', null), row('asg_b', 'per_b', 40)], dependencies: [] }, 'per_a', 'per_b')?.operations).toEqual([{ op: 'delete', entity: 'assignments', id: 'asg_a', expectedVersion: 1 }]);
    expect(handoverPlan({ assignments: [row('asg_a', 'per_a', 12.5), row('asg_b', 'per_b', null)], dependencies: [] }, 'per_a', 'per_b')?.operations.at(-1)).toMatchObject({ id: 'asg_b', data: { allocationPercent: 12.5 } });
    expect(handoverPlan({ assignments: [row('asg_a', 'per_a', null, 'Sponsor')], dependencies: [] }, 'per_a', 'per_c')?.operations).toEqual([{ op: 'update', entity: 'assignments', id: 'asg_a', expectedVersion: 1, data: { personId: 'per_c' } }]);
  });

  it('OWN-D156-AC-01 [unit] an older plan with one person twice on the project: the leaver\'s rows become one, the receiver\'s first row takes what is left of the sum', () => {
    const twice: HandoverSource = { assignments: [row('asg_1', 'per_a', 20), row('asg_2', 'per_a', 30, 'Lead')], dependencies: [] };
    expect(handoverPlan(twice, 'per_a', 'per_c')?.operations).toEqual([
      { op: 'delete', entity: 'assignments', id: 'asg_2', expectedVersion: 1 },
      { op: 'update', entity: 'assignments', id: 'asg_1', expectedVersion: 1, data: { personId: 'per_c', allocationPercent: 50, role: 'Lead' } },
    ]);
    const both: HandoverSource = { assignments: [row('asg_1', 'per_a', 60), row('asg_3', 'per_b', 30), row('asg_4', 'per_b', 40)], dependencies: [] };
    expect(handoverPlan(both, 'per_a', 'per_b')?.operations).toEqual([
      { op: 'delete', entity: 'assignments', id: 'asg_1', expectedVersion: 1 },
      { op: 'update', entity: 'assignments', id: 'asg_3', expectedVersion: 1, data: { allocationPercent: 60 } }, // 100 in all, of which the other row holds 40
    ]);
  });

  it('OWN-D156-AC-01 [unit] nothing to hand over: the leaver is not on the project, no receiver, or the same person', () => {
    const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 50)], dependencies: [dep('dep_1', 'per_x')] };
    expect(handoverPlan(source, 'per_x', 'per_c')).toBeNull();
    expect(handoverPlan(source, 'per_a', '')).toBeNull();
    expect(handoverPlan(source, 'per_a', 'per_a')).toBeNull();
  });
});

describe('the words of the Hand over dialog', () => {
  const people: HandoverPerson[] = [
    { id: 'per_a', name: 'Avery', kind: 'team', active: true }, { id: 'per_c', name: 'Casey', kind: 'team', active: true }, { id: 'per_b', name: 'Blake', kind: 'consultant', active: true },
    { id: 'per_s', name: 'Sam', kind: 'stakeholder', active: true }, { id: 'per_i', name: 'Indy', kind: 'team', active: false }, { id: 'per_d', name: 'Dana', kind: 'team', active: true, deletedAt: '2026-11-01T00:00:00Z' },
  ];
  const source: HandoverSource = { assignments: [row('asg_a', 'per_a', 60, 'Lead'), row('asg_c', 'per_c', 70)], dependencies: [dep('dep_1', 'per_a', 'open', 'Vendor contract'), dep('dep_2', 'per_a', 'resolved')] };

  it('OWN-D156-AC-02 [unit] the receivers are the active people but the leaver, by name; one on the project shows the allocation now and after, capped', () => {
    expect(receiverOptions(people, source, 'per_a')).toEqual([
      { value: 'per_b', label: 'Blake (consultant)' },
      { value: 'per_c', label: 'Casey (on this project: 70% now, 100% after)' },
      { value: 'per_s', label: 'Sam (stakeholder)' },
    ]);
  });

  it('OWN-D156-AC-02 [unit] what moves: the allocation, the role, the dependencies by name, and the leaver', () => {
    const merged = handoverPlan(source, 'per_a', 'per_c');
    expect(merged && moveLines(merged, names).map((line) => line.text)).toEqual([
      "Allocation: Avery's 60% and Casey's 70% make 130%. One person's allocation on a project is at most 100%, so Casey gets 100%.",
      'Role: Casey takes the role "Lead".',
      'Dependencies: Casey becomes the owner of the open dependency Avery owns on this project: "Vendor contract". 1 dependency that is resolved or superseded keeps Avery as owner.',
      'Avery is removed from this project, at once. Other projects are not touched.',
    ]);
    const plain = handoverPlan({ assignments: [row('asg_a', 'per_a', 50)], dependencies: [] }, 'per_a', 'per_c');
    expect(plain && moveLines(plain, names).map((line) => line.text).slice(0, 3)).toEqual(["Allocation: Casey gets Avery's 50%.", 'Role: Avery has no role on this project.', 'Dependencies: Avery owns no open dependency of this project.']);
    const added = handoverPlan({ assignments: [row('asg_a', 'per_a', 50, 'Lead'), row('asg_c', 'per_c', 30, 'Developer')], dependencies: [] }, 'per_a', 'per_c');
    expect(added && moveLines(added, names).map((line) => line.text).slice(0, 2)).toEqual(["Allocation: Avery's 50% is added to Casey's 30%: Casey gets 80%.", 'Role: Casey keeps the role "Developer"; Avery\'s role "Lead" is not kept.']);
    const none = handoverPlan({ assignments: [row('asg_a', 'per_a', null)], dependencies: [] }, 'per_a', 'per_c');
    expect(none && moveLines(none, names)[0]?.text).toBe('Allocation: Avery has no allocation on this project, so Casey gets none.');
  });

  it('OWN-D156-AC-02 [unit] a stakeholder on either side is said in a sentence (OWN-D151: the server gives no warning)', () => {
    const plan = handoverPlan({ assignments: [row('asg_a', 'per_a', 50)], dependencies: [] }, 'per_a', 'per_s');
    if (!plan) throw new Error('no plan');
    expect(stakeholderLine(plan, names)).toBeNull();
    expect(stakeholderLine(plan, { ...names, receiver: 'Sam', receiverKind: 'stakeholder' })).toBe('Sam is a stakeholder. A stakeholder has no capacity and carries no load, so the 50% is listed and counts for nothing. The lines below say what happens to the End date and the load.');
    expect(stakeholderLine(plan, { ...names, leaverKind: 'stakeholder' })).toBe("Avery is a stakeholder, so their 50% counted for nothing. With Casey it counts, at the capacity Casey has. The lines below say what happens to the End date and the load.");
    expect(stakeholderLine(plan, { ...names, leaverKind: 'stakeholder', receiverKind: 'stakeholder' })).toContain('are both stakeholders');
    const empty = handoverPlan({ assignments: [row('asg_a', 'per_a', null)], dependencies: [] }, 'per_a', 'per_s');
    if (!empty) throw new Error('no plan');
    expect(stakeholderLine(empty, { ...names, leaverKind: 'stakeholder' })).toBe('Avery is a stakeholder and has no allocation here, so no work moves: the role and the dependencies do.');
    expect(stakeholderLine(empty, { ...names, receiverKind: 'stakeholder' })).toBe('Casey is a stakeholder. A stakeholder has no capacity and carries no load, so nothing is added to the work on this project.');
  });

  it('OWN-D166-AC-09 [unit] the sentence about a stakeholder counts what is really added: nothing when the receiver has 100% already, the part that fits below it', () => {
    const at = (receiver: number) => handoverPlan({ assignments: [row('asg_s', 'per_s', 40), row('asg_c', 'per_c', receiver)], dependencies: [] }, 'per_s', 'per_c');
    const line = (receiver: number) => stakeholderLine(at(receiver) as NonNullable<ReturnType<typeof at>>, { ...names, leaver: 'Sam', leaverKind: 'stakeholder' });
    expect(line(100)).toBe('Sam is a stakeholder, so their 40% counted for nothing. Casey has 100% on this project already and gets no more, so no work is added.');
    expect(line(70)).toBe('Sam is a stakeholder, so their 40% counted for nothing. With Casey 30% of it counts, at the capacity Casey has. The lines below say what happens to the End date and the load.');
    expect(line(20)).toBe('Sam is a stakeholder, so their 40% counted for nothing. With Casey it counts, at the capacity Casey has. The lines below say what happens to the End date and the load.');
  });

  it('OWN-D156-AC-02 [unit] the dry run: the End date, whose load changes, the months the receiver is over-allocated, the warnings once', () => {
    const cell = (personId: string, name: string, ym: string, before: number, after: number, overBefore: boolean, overAfter: boolean) => ({ personId, name, ym, before, after, overBefore, overAfter, delta: after - before, availableDaysAfter: 20, bandBefore: 'full' as const, bandAfter: 'over' as const, rowKey: personId });
    const cells = [cell('per_c', 'Casey', '2027-02', 70, 130, false, true), cell('per_c', 'Casey', '2027-01', 115, 130, true, true), cell('per_a', 'Avery', '2027-01', 60, 0, false, false)];
    expect(overLine(cells, 'per_c', 'Casey')).toBe('Casey would be over-allocated (above 110%) in Jan 2027 and Feb 2027; 1 of them is new.');
    expect(overLine(cells, 'per_a', 'Avery')).toBeNull();
    expect(overLine([cells[0] as (typeof cells)[number]], 'per_c', 'Casey')).toBe('Casey would be over-allocated (above 110%) in Feb 2027.');
    const preview = {
      valid: true, sideEffects: [], warnings: [{ code: 'x', severity: 'warning' as const, message: 'Casey is inactive.', path: '/personId' }, { code: 'x', severity: 'warning' as const, message: 'Casey is inactive.', path: '/personId' }],
      impact: { finishChanges: [{ projectId: 'prj_1', projectKey: 'alpha', before: '2027-01-29', after: '2027-02-12' }], milestoneChanges: [], load: { changedCells: cells } },
    } as unknown as Parameters<typeof resultLines>[0];
    const lines = resultLines(preview, 'prj_1', 'per_c', 'Casey');
    expect(lines.map((line) => line.key)).toEqual(['end', 'load', 'over', 'warning-0']);
    expect(lines[0]?.text).toBe('End date 1/29/27 → 2/12/27.');
    expect(lines[1]?.text).toContain('Total load changes for 2 people');
    expect(lines[3]?.text).toBe('Casey is inactive.');
    expect(resultLines({ ...preview, valid: false }, 'prj_1', 'per_c', 'Casey')).toEqual([]);
  });

  it('OWN-D156-AC-02 [unit] a refusal in the server\'s words, and the toast', () => {
    expect(refusalText([{ message: 'The owner is not a known person.' }, { message: 'The owner is not a known person.' }], '')).toBe('The owner is not a known person.');
    expect(refusalText(undefined, '')).toBe('The server did not accept this hand-over.');
    expect(handedOverSaid('Avery', 'Casey')).toBe('Handed over from Avery to Casey.');
  });
});
