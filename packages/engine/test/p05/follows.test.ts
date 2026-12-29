import { describe, expect, it } from 'vitest';
import { applyFollows } from '../../src/index.ts';

const project = (id: string, groupId: string | null = null) => ({ id, groupId });
const dep = (id: string, projectId: string, target: { projectId: string; milestoneId: string | null } | null, sortOrder = 1) => ({
  id, projectId, type: 'project', title: id, target, eventId: null, needBy: null, window: null, status: 'open', sortOrder,
});

describe('BR-FOLLOWS examples', () => {
  it('GT-FOLLOWS-1 the Part 4 example: Alpha, Eta, Epsilon, Beta, Delta, Gamma, Zeta; the last follower of a project sits closest to it', () => {
    const snapshot = {
      projects: [project('alpha'), project('beta'), project('gamma', 'billing'), project('zeta', 'billing'), project('delta'), project('epsilon'), project('eta')],
      dependencies: [
        dep('d1', 'delta', { projectId: 'beta', milestoneId: null }, 1),
        dep('d2', 'delta', { projectId: 'gamma', milestoneId: null }, 2), // grouped target: never matches
        dep('d3', 'epsilon', { projectId: 'alpha', milestoneId: null }),
        dep('d4', 'eta', { projectId: 'alpha', milestoneId: null }),
        dep('d5', 'beta', { projectId: 'delta', milestoneId: 'm2' }), // a milestone target never matches
      ],
    };
    const input = ['alpha', 'beta', 'gamma', 'zeta', 'delta', 'epsilon', 'eta'];
    expect(applyFollows(snapshot, '2026-12-04', input)).toEqual(['alpha', 'eta', 'epsilon', 'beta', 'delta', 'gamma', 'zeta']);
    expect(input).toEqual(['alpha', 'beta', 'gamma', 'zeta', 'delta', 'epsilon', 'eta']); // the argument is not mutated
    // the first matching dependency wins even when a later one would also match, and a resolved or superseded status is ignored
    const again = { ...snapshot, dependencies: [{ ...dep('d9', 'eta', { projectId: 'beta', milestoneId: null }, 0), status: 'superseded' }, ...snapshot.dependencies] };
    expect(applyFollows(again, '2026-12-04', input)).toEqual(['alpha', 'epsilon', 'beta', 'eta', 'delta', 'gamma', 'zeta']); // hand-walked: delta after beta, epsilon after alpha, eta after beta
  });
});
