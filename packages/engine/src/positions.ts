// OWN-D85 (replaces OWN-D7): the number a person sees for a milestone is the number stored with it, and that number is the ORDER of the project's
// milestones: 1 to N in each project, no gaps, no duplicates, set by the server when a milestone is added, deleted or given another number. It never
// follows the dates. Deadlines have none (null) and are outside the order. This file is the one place that says how milestones are ordered by it
// (`byMilestoneNumber`) and how a requested number makes room (`placeMilestones`).
import { compareText } from './calc-types.ts';

/** Milestones in the order of their numbers. The ties (a number that is missing or used twice, which `pp verify` reports) fall to the id, so an order is always total. */
export const byMilestoneNumber = (a: { id: string; number: number | null }, b: { id: string; number: number | null }): number =>
  (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || compareText(a.id, b.id);

export interface PlacedMilestone {
  id: string;
  /** The number it holds now; null for one that is being added. */
  number: number | null;
  /** The number it is to have after the change; null keeps its place among the others. */
  wanted: number | null;
}

/**
 * The ids of one project's milestones in their order after a change; the number of each is its index plus 1. Those with no wanted number keep the order they
 * have (added ones come last, in the order given); each wanted one is then put in at its number and the later ones make room. So one changed number inserts the
 * milestone there and the ones between move by one, and several changed in one change set all end at the numbers they were given, whatever the order of the operations.
 * A wanted number past the end is the end.
 */
export function placeMilestones(milestones: readonly PlacedMilestone[]): string[] {
  const order = milestones.filter((m) => m.wanted === null).sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER)).map((m) => m.id);
  const wanted = milestones.filter((m): m is PlacedMilestone & { wanted: number } => m.wanted !== null).sort((a, b) => a.wanted - b.wanted);
  for (const m of wanted) order.splice(Math.min(Math.max(m.wanted, 1) - 1, order.length), 0, m.id);
  return order;
}
