// UI-919: the default goal colour by order. Dependency-free (no zod), so the web app and the importer take it from the same
// place (`@pp/schema/goal-colour` for the browser, the package root for Node).
const GOAL_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6'] as const;

/** The legacy series colours in order, cycling for `index >= 7`; a negative or non-integer index throws. */
export function defaultGoalColor(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new RangeError(`goal colour index must be a non-negative integer, got ${String(index)}`);
  return GOAL_COLORS[index % GOAL_COLORS.length] as string;
}
