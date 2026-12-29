// The calculation engine is pure (Part 4, CV-03): no I/O, no clock, no locale. BR-GEN-9 / BR-API-1: this file exports exactly the
// functions of the table of section 27 and nothing else but types (P05-AC-20 asserts it). `fitToDeadline` of that table is
// `finishBy` (R3-ASSIST, OWN-D145). The `explain*` functions and `variance` of that table are withdrawn (OWN-D138, OWN-D121). Everything else the services use is in
// `internal.ts` (`@pp/engine/internal`).
export { dayNumber, fromDayNumber, addDays, isoWeekday, isWeekday, mondayOf, monthIndex, monthStart, monthEnd, firstDayOfMonthAfter, monthLabel, nextWorkingDay, addWorkingDays } from './dates.ts';
export type { PlanDate } from './dates.ts';
export { frac, pct1, fracText, pctText, roundHalfUp, percentText, percent1Text, rateText, ceilFuzz, ceil1, fmtNum } from './rounding.ts';
export { weekdays, weekdaysInMonth } from './weekdays.ts';
export { calcSpan } from './links.ts';
export { capacityAt, capacityOrFull } from './capacity.ts';
export { computeSchedules, deriveSize, sizeBandFor, finishChanges, effectivePeriod } from './finish.ts';
export type { SizeFacts } from './finish.ts';
export type { ProjectSchedule, ScheduleMap, ScheduleInput, CalcSnapshot, PlanCalcSnapshot, PlanSettings } from './calc-types.ts';
export { planOrder } from './projects.ts';
export { applyFollows } from './order.ts';
export { computeWindow, ganttGeometry, ganttMilestoneRows } from './window.ts';
export type { Window, Month, GanttRow, GanttGeometry, GanttMilestoneRow, GanttMilestoneRows, GanttDeadline } from './window.ts';
export { extractEvents, eventsOnDay, eventsInMonth, evInRange } from './events.ts';
export type { PlanEvent, ViewScope } from './events.ts';
export { fiscalQuarters, quarterView } from './fiscal.ts';
export type { FiscalQuarter, QuarterStatus, QuarterProjectRow, QuarterViewQuarter, QuarterView } from './fiscal.ts';
export { computeLoad, loadBand } from './load.ts';
export type { LoadOptions, LoadRow, LoadContribution, LoadResult, LoadBand } from './load.ts';
export { dependencyTracker } from './tracker.ts';
export type { TrackerRow, TrackerGroup, TrackerResult } from './tracker.ts';
export { scheduleNotes } from './notes.ts';
export type { ScheduleNote } from './notes.ts';
export { validate } from './snapshot.ts';
export type { PlanSnapshot, ValidationExtras, ValidationScope, ValidationResult } from './snapshot.ts';
export { sizeBreakdown } from './size.ts';
export type { SizeBreakdown, SizeBreakdownTask, SizeBreakdownAssignment, SizeBreakdownWait } from './size.ts';
export { finishBy } from './finish-by.ts';
export type { FinishBy, FinishByHold, FinishByReason, FinishByResult, EarlierStart, LessScope, MorePeople, NotPossible } from './finish-by.ts';
export { planHealth } from './health.ts';
export type { HealthFinding, HealthCheck, HealthCheckId, HealthReport, HealthOptions } from './health.ts';
export { toDisplayHours, toDays } from './units.ts';
export type { Issue } from './validate.ts';
