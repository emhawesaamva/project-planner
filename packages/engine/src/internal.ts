// Everything the engine implements that BR-API-1 does not list: the single-document rules the services call (CV-03), the code
// registry, constants and helper types. Not the package surface (BR-GEN-9): only `index.ts` is. Reached as `@pp/engine/internal`.
export * from './capacity.ts';
export * from './codes.ts';
export * from './projects.ts';
export * from './children.ts';
export * from './links.ts';
export * from './units.ts';
export { validateSettings, validateCapacity, validateEvent, validateUniqueName, personWarnings, placeholderWarnings, foldName, decimalPlaces } from './validate.ts';
export type { Issue, SettingsLike, CapacityInput, EventInput, AllocationSpan } from './validate.ts';
export { headingDue } from './window.ts';
export { isRealDay } from './dates-check.ts';
export * from './labels.ts';
export { isLive, byOrderThenId, compareText, countsForNothing, isStakeholder } from './calc-types.ts';
export { OVER_LIMIT, isOverAllocated, loadWindow, longerWindow } from './load.ts'; // the months the checks and the impact of a preview read (owner 2026-12-30)
export { loadPair, loadShares, loadText } from './rounding.ts'; // owner 2026-12-30: how a load figure is written (not part of the BR-API-1 surface)
/** The semantic version of the engine, reported in `meta.engineVersion` (API-094). */
export const ENGINE_VERSION = '1.0.0';
export * from './positions.ts';
export * from './waits.ts';
export { holidayName, holidaysIn, isWorkingDayNumber } from './holidays.ts'; // OWN-D99
export * from './redate.ts';
export { milestonePlannedDates, milestoneTaskEnds, shownDates } from './finish.ts';
export type { ShownDate } from './finish.ts';
export { quarterNoStart } from './fiscal.ts'; // P4 (OWN-D75)

// OWN-D150 (b): what each dependency on a project waits for and when it is delivered; for the impact of a preview (not part of the BR-API-1 surface)
export { dependencyDeliveries } from './tracker.ts';
export type { DependencyDelivery } from './tracker.ts';
// OWN-D163: the work that ends later while the End date stays; for the impact of a preview (not part of the BR-API-1 surface)
export { WORK_END_MARGIN_DAYS, workEndChanges } from './impact.ts';
export type { WorkEndChange } from './impact.ts';
