// Test support: the stored `plan` fixture documents as the engine's snapshot (`_id` becomes `id`). Never imported by production code.
import type { PlanCalcSnapshot } from '../../../../packages/engine/src/calc-types.ts';
import type { StoredData } from '../../coverage-predicates.ts';

const withId = (docs: readonly Record<string, unknown>[] | undefined): Record<string, unknown>[] => (docs ?? []).map((doc) => ({ ...doc, id: String(doc._id) }));

export interface PlanCalc extends PlanCalcSnapshot {
  groups: { id: string; name: string }[];
  keyToId: Record<string, string>;
  idToKey: Record<string, string>;
}

export function planCalc(data: StoredData): PlanCalc {
  const projects = withId(data.projects) as unknown as PlanCalcSnapshot['projects'][number][];
  return {
    settings: (data.settings ?? [])[0] as unknown as PlanCalcSnapshot['settings'],
    people: withId(data.people) as unknown as PlanCalcSnapshot['people'][number][],
    events: withId(data.events) as unknown as PlanCalcSnapshot['events'][number][],
    projects,
    milestones: withId(data.milestones) as unknown as PlanCalcSnapshot['milestones'][number][],
    tasks: withId(data.tasks) as unknown as PlanCalcSnapshot['tasks'][number][],
    assignments: withId(data.assignments) as unknown as PlanCalcSnapshot['assignments'][number][],
    dependencies: withId(data.dependencies) as unknown as PlanCalcSnapshot['dependencies'][number][],
    groups: withId(data.groups) as unknown as { id: string; name: string }[],
    keyToId: Object.fromEntries(projects.map((p) => [p.key, p.id])),
    idToKey: Object.fromEntries(projects.map((p) => [p.id, p.key])),
  };
}
