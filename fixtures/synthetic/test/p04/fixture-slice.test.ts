import { describe, expect, it } from 'vitest';
import { ulidFor } from '@pp/schema';
import { PREDICATES } from '../../coverage-predicates.ts';
import { loadedFixture } from '../loaded.ts';

const PREDICATE_NAMES = ['fx04', 'fx05', 'fx08', 'fx09', 'fx11', 'fx12', 'fx13', 'fx14', 'fx15', 'fx16', 'fx18', 'fx19', 'fx21', 'fx27', 'fx32', 'fx33', 'fx36'] as const; // OWN-D37: fx22 and fx34 are retired with the milestone owner

describe('fixture slice of P4', () => {
  it('P04-AC-23 [unit] fixture slice 4 loads all children and external references through change sets; FX-04, FX-05, FX-08, FX-09, FX-11..19, FX-21, FX-27, FX-32, FX-33 pass and fail when the feature is dropped', async () => {
    const { data, counts, loadMs } = await loadedFixture();
    expect(loadMs).toBeLessThan(3000);
    // the QA-206 children table: 21 milestones (4 deadlines among them; the 2 key dates were removed, OWN-D16), 11 tasks, 12 assignments, 15 dependencies, 5 references (OWN-D44)
    expect(counts).toMatchObject({ projects: 11, milestones: 21, tasks: 11, assignments: 12, dependencies: 15, externalRefs: 5 }); // OWN-D44: Beta's Confluence link is gone
    const stored = (name: string) => data[name] ?? [];
    expect(stored('milestones')).toHaveLength(21);
    expect(stored('tasks')).toHaveLength(11);
    expect(stored('assignments')).toHaveLength(12);
    expect(stored('dependencies')).toHaveLength(15);
    expect(stored('milestones').filter((m) => m.kind === 'deadline')).toHaveLength(4);
    expect(stored('milestones').filter((m) => m.kind === 'key-date')).toHaveLength(0);

    // deterministic ids; numbers follow the table (alpha 1 and 2; kinds other than milestone carry none)
    const projects = stored('projects');
    const alpha = projects.find((project) => project.key === 'alpha-upgrade') as Record<string, unknown>;
    expect(stored('milestones').find((m) => m.projectId === alpha._id && m.number === 1)?._id).toBe(ulidFor('mil', 'alpha-upgrade#1', 0));
    expect(stored('milestones').filter((m) => m.kind !== 'milestone').every((m) => m.number === null)).toBe(true);
    expect(alpha.nextMilestoneNumber).toBe(3);
    // external references: projects alpha, beta and theta; a milestone; a task; none on kappa
    const refKeys = [...projects, ...stored('milestones'), ...stored('tasks')].flatMap((doc) => (doc.externalRefKeys as string[] | undefined) ?? []).sort();
    expect(refKeys).toEqual(['jira:alpha-101', 'jira:alpha-110', 'jira:beta-201', 'jira:beta-220', 'jira:theta-9']);
    // the closed projects were closed after their children were written (OWN-D24: no previous rank is recorded any more)
    expect(projects.find((project) => project.key === 'theta-legacy-retire')).toMatchObject({ lifecycle: 'complete', closure: { previousRank: null } });
    // every write was a change set on the system channel by usr_system, except the staged re-plan (R1-BASE) by the owner user
    expect((data.changeSets ?? []).every((changeSet) => (changeSet.actor as { userId: string }).userId === (changeSet.reason === 'Re-plan after vendor slip' ? 'usr_owner' : 'usr_system') && changeSet.channel === 'system')).toBe(true);

    // the predicates of this slice pass on the stored data ...
    for (const name of PREDICATE_NAMES) expect(PREDICATES[name]?.(data), name).toBe(true);
    // ... and fail when the feature is dropped
    const dropWhere = (collection: string, keep: (doc: Record<string, unknown>) => boolean) => ({ ...data, [collection]: stored(collection).filter(keep) });
    const idOf = (key: string) => projects.find((project) => project.key === key)?._id;
    expect(PREDICATES.fx04?.({ ...data, assignments: [...stored('assignments'), { projectId: idOf('zeta-portal-refresh'), personId: 'x' }] })).toBe(false);
    expect(PREDICATES.fx05?.(dropWhere('milestones', (m) => !(m.kind === 'deadline' && m.projectId === idOf('kappa-vendor-review'))))).toBe(false);
    expect(PREDICATES.fx08?.(dropWhere('dependencies', (d) => d.title !== 'Gamma Hand-over'))).toBe(false);
    expect(PREDICATES.fx09?.(dropWhere('dependencies', (d) => !(d.title === 'Vendor licence key' && d.projectId === idOf('beta-migration'))))).toBe(false);
    expect(PREDICATES.fx11?.(dropWhere('milestones', (m) => m.status !== 'done' || m.projectId !== idOf('gamma-hand-over')))).toBe(false);
    expect(PREDICATES.fx12?.(dropWhere('milestones', (m) => m.name !== 'Weekend load window'))).toBe(false);
    expect(PREDICATES.fx13?.(dropWhere('milestones', (m) => m.name !== 'Training complete'))).toBe(false);
    expect(PREDICATES.fx14?.(dropWhere('events', (e) => e.name !== 'Vendor audit window'))).toBe(false);
    expect(PREDICATES.fx15?.(dropWhere('tasks', (t) => t.status !== 'done'))).toBe(false);
    expect(PREDICATES.fx16?.(dropWhere('milestones', (m) => m.name !== 'Hand-over'))).toBe(false);
    expect(PREDICATES.fx18?.(dropWhere('tasks', (t) => t.name !== 'Vendor sign-off'))).toBe(false);
    expect(PREDICATES.fx19?.({ ...data, tasks: [...stored('tasks'), { projectId: idOf('epsilon-data-cleanse') }] })).toBe(false);
    expect(PREDICATES.fx17).toBeUndefined(); // FX-17 (an entered size ignored next to task days) was removed with OWN-D50
    expect(PREDICATES.fx20).toBeUndefined(); // FX-20 (key dates) was removed with the kind (OWN-D16)
    expect(PREDICATES.fx21?.(dropWhere('assignments', (a) => a.allocationPercent !== null))).toBe(false);
    expect(PREDICATES.fx22).toBeUndefined(); // FX-22 (person-clash pairs) was removed with the milestone owner (OWN-D37)
    expect(PREDICATES.fx27?.(dropWhere('tasks', (t) => t.name !== 'Extract scripts'))).toBe(false);
    expect(PREDICATES.fx32?.(dropWhere('dependencies', (d) => d.title !== 'Delta'))).toBe(false);
    expect(PREDICATES.fx33?.(dropWhere('dependencies', (d) => d.status !== 'conflict'))).toBe(false);
    expect(PREDICATES.fx34).toBeUndefined(); // FX-34 (a milestone owner with no assignment) was removed with the milestone owner (OWN-D37)
    expect(PREDICATES.fx36?.(dropWhere('attachments', (a) => a.projectId !== idOf('alpha-upgrade')))).toBe(false); // OWN-D109: the marked task text is gone
  }, 60_000);
});
