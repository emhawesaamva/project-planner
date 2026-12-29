// BR-VALIDATE (section 15.1 and 15.2 subset for P2): reference-data rules as pure functions over the document the
// service is about to write. Each returns issues; the service turns errors into a 422 (or 409 `duplicate`) and warnings
// into `warnings[]`. BR-VALIDATE completes at P4 with the plan-wide snapshot function `validate`.
import { isRealDay } from './dates-check.ts';
import type { IssueCode } from './codes.ts';

export interface Issue {
  code: IssueCode;
  severity: 'error' | 'warning';
  message: string;
  entity: string;
  entityId: string | null;
  /** JSON Pointer inside the document, `''` for the document itself. */
  path: string;
  /** The owning project when the document belongs to one (BR-VALIDATE section 15). */
  projectId?: string | null;
  params?: Record<string, string | number | null>;
}

const error = (code: IssueCode, message: string, entity: string, entityId: string | null, path: string, params?: Issue['params']): Issue => ({
  code, severity: 'error', message, entity, entityId, path, ...(params ? { params } : {}),
});
const warning = (code: IssueCode, message: string, entity: string, entityId: string | null, path: string, params?: Issue['params']): Issue => ({
  code, severity: 'warning', message, entity, entityId, path, ...(params ? { params } : {}),
});

export function decimalPlaces(value: number): number {
  const match = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/i.exec(String(value));
  if (!match) return 0;
  return Math.max(0, (match[1]?.length ?? 0) - (match[2] === undefined ? 0 : Number(match[2])));
}

// ---- settings --------------------------------------------------------------------------------------------------

export interface SettingsLike {
  windowMonths?: number;
  fiscalYearStartMonth?: number;
  hoursPerDay?: number;
  dependencySoonDays?: number;
  staleDaysDefault?: number;
  sizeBands?: { size: string; maxDays: number | null }[];
  loadBands?: number[];
  horizonNotes?: { month: string; note: string }[];
  peopleOrder?: string[];
}

const SIZES = ['XS', 'S', 'M', 'L', 'XL'];

/** DM-100..103: every range and constraint of the `settings` document, for the keys present. */
export function validateSettings(settings: SettingsLike): Issue[] {
  const issues: Issue[] = [];
  const bad = (path: string, message: string): void => void issues.push(error('settings.invalid', message, 'settings', 'settings', path));
  const int = (key: keyof SettingsLike, min: number, max: number): void => {
    const value = settings[key] as number | undefined;
    if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) bad(`/${key}`, `${key} must be a whole number from ${min} to ${max}.`);
  };
  int('windowMonths', 1, 36);
  int('fiscalYearStartMonth', 1, 12);
  int('dependencySoonDays', 1, 365);
  int('staleDaysDefault', 1, 3650);
  if (settings.hoursPerDay !== undefined && (!(settings.hoursPerDay >= 1 && settings.hoursPerDay <= 24) || decimalPlaces(settings.hoursPerDay) > 2)) bad('/hoursPerDay', 'hoursPerDay must be from 1 to 24 with at most 2 decimals.');
  const bands = settings.sizeBands;
  if (bands !== undefined) {
    if (bands.length !== 5 || bands.some((band, index) => band.size !== SIZES[index])) bad('/sizeBands', 'sizeBands must hold XS, S, M, L and XL in that order.');
    else {
      const bounded = bands.slice(0, 4).map((band) => band.maxDays);
      if (bounded.some((days) => days === null || !(days > 0) || days > 10_000 || decimalPlaces(days) > 3)) bad('/sizeBands', 'maxDays of XS, S, M and L must be above 0, at most 10000, with at most 3 decimals.');
      else if (bounded.some((days, index) => index > 0 && (days as number) <= (bounded[index - 1] as number))) bad('/sizeBands', 'maxDays must be strictly ascending from XS to L.');
      if (bands[4]?.maxDays !== null) bad('/sizeBands/4/maxDays', 'XL is open-topped: its maxDays must be null.');
    }
  }
  const loads = settings.loadBands;
  if (loads !== undefined && (loads.length !== 5 || loads.some((value, index) => !(value > 0 && value <= 10) || decimalPlaces(value) > 2 || (index > 0 && value <= (loads[index - 1] as number))))) {
    bad('/loadBands', 'loadBands must be five strictly ascending numbers above 0 and at most 10, with at most 2 decimals.');
  }
  const notes = settings.horizonNotes;
  if (notes !== undefined && (notes.length > 60 || new Set(notes.map((note) => note.month)).size !== notes.length)) bad('/horizonNotes', 'horizonNotes holds at most 60 notes and each month once.');
  const order = settings.peopleOrder;
  if (order !== undefined && new Set(order).size !== order.length) bad('/peopleOrder', 'peopleOrder must not repeat a person.');
  return issues;
}

// ---- capacity (availability) -----------------------------------------------------------------------------------

export interface CapacityInput {
  from?: string | null;
  percent?: number | null;
}

/** DM-140, API-178: the rules of an availability history; paths are relative to the person (`/capacity/<row>/<member>`). */
export function validateCapacity(rows: readonly CapacityInput[], entityId: string | null, basePath = '/capacity'): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const from = row.from ?? null;
    if (from !== null && !isRealDay(from)) issues.push(error('capacity.from_invalid', 'The availability start is not a real day.', 'people', entityId, `${basePath}/${index}/from`));
    const key = from ?? '\u0000start';
    if (seen.has(key)) issues.push(error('capacity.from_duplicate', 'Two availability rows start on the same day.', 'people', entityId, `${basePath}/${index}/from`));
    seen.add(key);
    const percent = row.percent ?? null;
    if (percent !== null) {
      if (!(percent >= 0 && percent <= 100)) issues.push(error('capacity.percent_range', 'Capacity must be from 0 to 100.', 'people', entityId, `${basePath}/${index}/percent`));
      else if (decimalPlaces(percent) > 1) issues.push(error('value.precision_exceeded', 'Availability has at most one decimal.', 'people', entityId, `${basePath}/${index}/percent`));
    }
  });
  if (rows.length > 200) issues.push(error('capacity.from_duplicate', 'At most 200 availability rows.', 'people', entityId, basePath));
  return issues;
}

// ---- events ------------------------------------------------------------------------------------------------------

export interface EventInput {
  start: string;
  finish: string;
  scope: 'all' | 'projects';
  projectIds: readonly string[];
}

/** DM-410. `knownProjectIds` is the set of ids that exist; absent means the existence check is skipped. */
export function validateEvent(event: EventInput, entityId: string | null, knownProjectIds?: ReadonlySet<string>): Issue[] {
  const issues: Issue[] = [];
  if (!isRealDay(event.start) || !isRealDay(event.finish) || event.start > event.finish) {
    issues.push(error('event.dates_invalid', 'The start and finish must be real days with the start not after the finish.', 'events', entityId, '/start'));
  }
  if (event.scope === 'projects' && (event.projectIds.length === 0 || (knownProjectIds !== undefined && event.projectIds.some((id) => !knownProjectIds.has(id))))) {
    issues.push(error('event.scope_projects_required', 'A window for selected projects needs at least one existing project.', 'events', entityId, '/projectIds'));
  }
  return issues;
}

// ---- names -------------------------------------------------------------------------------------------------------

export const foldName = (name: string): string => name.normalize('NFC').toLowerCase();

/** goal.name_duplicate, group.name_duplicate, person.name_duplicate: case-insensitive; `others` includes soft-deleted names (DM-020). */
export function validateUniqueName(kind: 'goal' | 'group' | 'person', name: string, others: readonly string[], entityId: string | null): Issue[] {
  const code = `${kind}.name_duplicate` as const;
  const entity = kind === 'person' ? 'people' : `${kind}s`;
  return others.some((other) => foldName(other) === foldName(name)) ? [error(code, `Another ${kind} already uses this name.`, entity, entityId, '/name')] : [];
}

// ---- warnings ---------------------------------------------------------------------------------------------------

export interface AllocationSpan {
  /** The assignment's start; null when it has none (skipped by `person.capacity_starts_late`). */
  from: string | null;
}

/**
 * BR-VALIDATE §15.2. OWN-D51 (2026-12-20) retired both person warnings, `person.capacity_not_set` and `person.capacity_starts_late`: an unset capacity counts
 * as 100 %, so there is nothing to fix. The function stays so that its callers keep one place to add a person warning; it returns none.
 */
export function personWarnings(person: { id: string | null; capacity: readonly CapacityInput[] }, allocations: readonly AllocationSpan[]): Issue[] {
  void person; void allocations;
  return [];
}

const PLACEHOLDER = '__________';

/** `text.placeholder`: a text field equal to ten underscores after trimming. `fields` maps a JSON Pointer to the text. */
export function placeholderWarnings(entity: string, entityId: string | null, fields: Readonly<Record<string, string | null | undefined>>): Issue[] {
  return Object.entries(fields).flatMap(([path, value]) => (typeof value === 'string' && value.trim() === PLACEHOLDER ? [warning('text.placeholder', 'Placeholder text was left in this field.', entity, entityId, path)] : []));
}
