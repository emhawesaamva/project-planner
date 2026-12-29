import { describe, expect, it } from 'vitest';
import { planOrder } from '../../src/index.ts';
import { startDateOrder } from '../../src/internal.ts';
import type { PlanOrderInput } from '../../src/internal.ts';

const P = (key: string, rank: number | null, groupId: string | null = null, startDate: string | null = null, lifecycle = 'active', deletedAt: unknown = null): PlanOrderInput => ({ id: key, key, rank, groupId, startDate, lifecycle, deletedAt });

/** A small seeded generator, so the property cases are the same on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('planOrder (OWN-D24: the order of a listing that shows group headings)', () => {
  it('P03-AC-05 [unit] planOrder: groups by their earliest start date (no dated member last, then smallest key, then group id), a group is contiguous, "No group" last by start date; always a permutation of the in-plan ids', () => {
    // groups ordered by the earliest start date among their in-plan members, whatever the ranks
    expect(planOrder([P('b1', 1, 'gb', '2027-03-01'), P('a1', 1, 'ga', '2027-02-01'), P('a2', 2, 'ga', '2027-01-01')])).toEqual(['a2', 'a1', 'b1']); // OWN-D93: inside the group by start date, not rank
    // a group with no dated member comes after every dated group; ties by the smallest member key, then group id
    expect(planOrder([P('u', 1, 'gnone'), P('d', 1, 'gdated', '2030-01-01')])).toEqual(['d', 'u']);
    expect(planOrder([P('m2', null, 'gy'), P('m1', null, 'gz'), P('k', null, 'gx', null), P('m0', null, 'gx')])).toEqual(['k', 'm0', 'm1', 'm2']);
    expect(planOrder([P('same', 1, 'g2', '2027-01-01'), P('same-too', 1, 'g1', '2027-01-01')])).toEqual(['same', 'same-too']);
    // ungrouped projects come after every group, by start date (no start date last), then key; the rank is ignored
    expect(planOrder([P('n3', 1), P('n1', 9, null, '2027-01-01'), P('n2', 5, null, '2027-01-01'), P('g', null, 'g1', '2030-01-01')])).toEqual(['g', 'n1', 'n2', 'n3']);
    // closed and deleted projects are not in the plan (BR-GEN-6); input order does not matter
    const mixed = [P('a', 1, null, '2027-01-01'), P('b', 2, null, '2027-01-02', 'active', new Date()), P('c', 3, null, '2027-01-03', 'complete'), P('d', null, null, null, 'proposed')];
    expect(planOrder(mixed)).toEqual(['a', 'd']);
    expect(planOrder([...mixed].reverse())).toEqual(['a', 'd']);

    // property: a permutation of the in-plan ids, group members contiguous, and groups appear by earliest start date
    const rnd = random(20261204);
    const days = ['2027-01-04', '2027-02-01', '2027-03-01', '2027-04-05', null];
    for (let round = 0; round < 300; round += 1) {
      const count = 1 + Math.floor(rnd() * 14);
      const projects = Array.from({ length: count }, (_, index) =>
        P(`p${String(index).padStart(2, '0')}`, rnd() < 0.3 ? null : 1 + Math.floor(rnd() * 3), rnd() < 0.6 ? `g${Math.floor(rnd() * 3)}` : null, days[Math.floor(rnd() * days.length)] ?? null, rnd() < 0.2 ? 'complete' : 'active'));
      const order = planOrder(projects);
      const live = projects.filter((project) => project.lifecycle === 'active');
      expect([...order].sort()).toEqual(live.map((project) => project.id).sort());
      const byId = new Map(projects.map((project) => [project.id, project]));
      let lastEarliest = '';
      let seenUngrouped = false;
      const seenGroups: string[] = [];
      for (const id of order) {
        const project = byId.get(id) as PlanOrderInput;
        if (project.groupId === null) { seenUngrouped = true; continue; }
        expect(seenUngrouped, 'No group is last').toBe(false);
        if (seenGroups.at(-1) !== project.groupId) {
          expect(seenGroups.includes(project.groupId), `${project.groupId} contiguous`).toBe(false);
          seenGroups.push(project.groupId);
          const earliest = live.filter((p) => p.groupId === project.groupId).map((p) => p.startDate ?? '9999').sort()[0] as string;
          expect(earliest >= lastEarliest).toBe(true);
          lastEarliest = earliest;
        }
      }
    }
  });

  it('two groups may share rank 1: each group orders its own members, the groups are ordered by earliest start date', () => {
    const order = planOrder([P('x1', 1, 'gx', '2027-05-01'), P('x2', 2, 'gx', '2027-01-01'), P('y1', 1, 'gy', '2027-02-01'), P('y2', 2, 'gy', '2027-06-01')]);
    // gx has the earliest start (x2, 2027-01-01) so it goes first; inside a group the start date decides, not the rank (OWN-D93)
    expect(order).toEqual(['x2', 'x1', 'y1', 'y2']);
  });

  it('group order follows the earliest start date of the members, not the rank', () => {
    expect(planOrder([P('late', 1, 'g-late', '2027-09-01'), P('early', 7, 'g-early', '2027-01-04'), P('mid', 3, 'g-mid', '2027-05-01')])).toEqual(['early', 'mid', 'late']);
  });

  it('OWN-D93-AC-01 [unit] inside a group the order is the start date (no start date last), then the key, whatever the ranks', () => {
    expect(planOrder([P('c', 2, 'g', '2027-01-01'), P('b', 2, 'g', null), P('a', 2, 'g', '2027-03-01'), P('d', 2, 'g', '2027-03-01'), P('first', 1, 'g', '2027-12-01')])).toEqual(['c', 'a', 'd', 'first', 'b']);
  });

  it('OWN-D93 ranked and unranked members of a group are mixed by start date (no start date last), then key', () => {
    expect(planOrder([P('u-none', null, 'g'), P('u-late', null, 'g', '2027-06-01'), P('r', 9, 'g', '2027-12-31'), P('u-early', null, 'g', '2027-02-01'), P('u-b', null, 'g')])).toEqual(['u-early', 'u-late', 'r', 'u-b', 'u-none']);
  });

  it('ungrouped projects are ordered by start date with a project that has no start date last, whatever the rank', () => {
    expect(planOrder([P('nostart', 1), P('late', 2, null, '2028-01-01'), P('early', null, null, '2027-01-01'), P('tie-b', 5, null, '2027-06-01'), P('tie-a', 4, null, '2027-06-01')])).toEqual(['early', 'tie-a', 'tie-b', 'late', 'nostart']);
  });

  it('a closed, deleted or unplanned lifecycle is never in the order; proposed, active and paused are', () => {
    expect(planOrder([P('a', null, null, null, 'complete'), P('b', null, null, null, 'paused'), P('c', null, null, null, 'active', new Date()), P('d', null, null, null, 'cancelled'), P('e', 1, null, null, 'proposed')])).toEqual(['b', 'e']);
  });
});

describe('startDateOrder (OWN-D24: the order of a listing that shows no group headings)', () => {
  it('is the entered start date ascending, no start date last, then the key; groups and ranks play no part', () => {
    const projects = [P('nostart', 1, 'g1'), P('b', 1, 'g2', '2027-02-01'), P('a', 9, null, '2027-02-01'), P('early', null, 'g1', '2027-01-01'), P('closed', 1, null, '2026-01-01', 'complete')];
    expect(startDateOrder(projects)).toEqual(['early', 'a', 'b', 'nostart']);
    expect(startDateOrder([...projects].reverse())).toEqual(['early', 'a', 'b', 'nostart']);
  });
});
