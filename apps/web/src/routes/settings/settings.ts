// OWN-D111: Settings, General. Pure logic only (no React, no I/O): who may change what, and for each setting what its field opens with, how the
// text is read, the patch it sends and the words of its preview. Left out because nothing reads them since OWN-D51: `staleDaysDefault` and
// `horizonNotes`. Left out because it is not a setting to type: `peopleOrder`. `schemaVersion` is the server's.
import type { components } from '../../api/generated/schema';
import type { FieldParse } from '../../components/entry/fieldParse.ts';
import { numberText } from '../../components/entry/numberInput.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { formatDate } from '../../dates.ts';
import { labelOf } from '../../components/labels.ts';

export type SettingsDoc = components['schemas']['SettingsGetData'];
export type SettingsPatch = Omit<components['schemas']['SettingsUpdateRequest'], 'reason' | 'previewHash'>;

type Session = { authenticated?: boolean; user?: { role?: string | null } | null } | null | undefined;
const roleOf = (session: Session): string | null => (session?.authenticated === true ? session.user?.role ?? null : null);
/** General, Restore and the delete of a project (OWN-D119) are the owner's (UI 4.14); the server stays the authority. */
export const isOwner = (session: Session): boolean => roleOf(session) === 'owner';
/** Goals, groups and calendar windows: the owner and a planner. */
export const canPlan = (session: Session): boolean => ['owner', 'planner'].includes(roleOf(session) ?? '');

export type BackupStatus = components['schemas']['SystemBackupStatusData'];

/** `12/26/26` in the time zone of the settings. */
function backupDay(at: Date, timezone: string): string {
  return formatDate(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at));
}

/** `12/26/26, 2:30 AM` in the time zone of the settings. */
export function backupTime(stamp: string, timezone: string): string {
  const at = new Date(stamp);
  return `${backupDay(at, timezone)}, ${new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\s/g, ' ')}`;
}

/** OWN-D133: the backup line of General. `warnings` is empty when all is well; a server without backups is not a fault. */
export function backupText(status: BackupStatus, timezone: string): { line: string | null; warnings: string[] } {
  if (!status.configured) return { line: 'Backups are not set up on this server.', warnings: [] };
  const { state, lastSuccessAt, ageHours } = status;
  const warnings: string[] = [];
  if (state === 'failed') warnings.push('The last backup run failed.');
  if (state === 'interrupted') warnings.push('The last backup run did not finish.');
  if (state === 'unknown') warnings.push('The result of the last backup run cannot be read.');
  if (lastSuccessAt === null || ageHours === null) {
    if (state === 'running') return { line: 'The first backup is running now.', warnings };
    return { line: null, warnings: state === 'unknown' ? warnings : [...warnings, 'There is no good backup.'] };
  }
  if (!status.fresh) warnings.push(ageHours >= status.maxAgeHours ? `The last good backup is older than ${status.maxAgeHours} hours.` : 'The time of the last good backup is in the future.');
  const age = ageHours === 0 ? 'less than an hour ago' : `${ageHours} ${ageHours === 1 ? 'hour' : 'hours'} ago`;
  return { line: `Last ${warnings.length > 0 ? 'good ' : ''}backup: ${backupTime(lastSuccessAt, timezone)}, ${age}`, warnings };
}

/**
 * OWN-D149: the second line of the Backups section, what the owner's Mac last reported about its own copy. A statement by the Mac, shown in words; every state
 * but a good report is a warning. Where the server makes no backups there is no line. The name of a set holds the time it was made (`pp-20261226T023000Z-d`).
 */
export function macCopyText(status: BackupStatus, timezone: string): { line: string | null; warnings: string[] } {
  if (!status.configured) return { line: null, warnings: [] };
  const { state, checkedAt, newestSet, sets, silentDays } = status.macCopy;
  if (state === 'never') return { line: null, warnings: ['The Mac has not reported yet.'] };
  if (state === 'stale') return { line: null, warnings: [`The Mac has not reported for ${silentDays ?? 'some'} days.`] };
  if (state === 'unreadable' || checkedAt === null || sets === null) return { line: null, warnings: ["The Mac's report cannot be read."] };
  const made = /^pp-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-/.exec(newestSet ?? '');
  const held = made === null || sets === 0 ? 'no backups there yet'
    : `${sets} ${sets === 1 ? 'backup' : 'backups'}, newest from ${backupDay(new Date(`${made[1]}-${made[2]}-${made[3]}T${made[4]}:${made[5]}:${made[6]}Z`), timezone)}`;
  const warnings = state === 'quarantined' ? ['A copy on the Mac failed its check.'] : state === 'pull_failed' ? ['The last pull on the Mac did not complete.'] : [];
  return { line: `Copy on your Mac: checked ${backupTime(checkedAt, timezone)}, ${held}.`, warnings };
}

/** The tabs in their order; Projects directly below Goals (OWN-D131); System last (OWN-D158). */
export const SECTIONS = [
  { id: 'general', label: 'General' }, { id: 'goals', label: 'Goals' }, { id: 'projects', label: 'Projects' }, { id: 'groups', label: 'Groups' }, { id: 'events', label: 'Calendar windows' }, { id: 'trash', label: 'Trash' }, { id: 'system', label: 'System' },
] as const;
/** OWN-D158: System is the owner's alone; nobody else has its tab. */
export const OWNER_SECTIONS: readonly string[] = ['system'];
export type SectionId = (typeof SECTIONS)[number]['id'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (month: number): string => (MONTHS[(month - 1) % 12] ?? '').slice(0, 3);
/** The four quarters a fiscal year that starts in `month` has: "Q1 Oct to Dec, Q2 Jan to Mar, ...". */
export const quartersText = (month: number): string => [0, 1, 2, 3].map((q) => `Q${q + 1} ${short(month + q * 3)} to ${short(month + q * 3 + 2)}`).join(', ');

export function parseWhole(text: string, label: string, min: number, max: number): FieldParse<number> {
  const cleaned = text.trim();
  const value = Number(cleaned);
  if (!/^\d{1,6}$/.test(cleaned) || value < min || value > max) return { ok: false, error: `${label} is a whole number from ${min} to ${max}.` };
  return { ok: true, value };
}

export function parseHours(text: string): FieldParse<number> {
  const cleaned = text.trim().replace(/\s*h$/i, '');
  const value = Number(cleaned);
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(cleaned) || value < 1 || value > 24) return { ok: false, error: 'Hours per day is a number from 1 to 24 with at most 2 decimals.' };
  return { ok: true, value };
}

/** The address Jira keys are linked to; empty clears it; a trailing slash is dropped (the server takes none). */
export function parseJira(text: string): FieldParse<string | null> {
  const value = text.trim().replace(/\/+$/, '');
  if (value === '') return { ok: true, value: null };
  return /^https:\/\/[^?#\s]+[^/?#\s]$/.test(value) ? { ok: true, value } : { ok: false, error: 'Enter an address that starts with https: and has no ? or #.' };
}

/** One upper bound of the size bands: above the band before it and below the band after it (DM-100). */
export function parseSizeBand(text: string, index: number, bands: SettingsDoc['sizeBands']): FieldParse<number> {
  const band = bands[index];
  const cleaned = text.trim().replace(/\s*d(ays?)?$/i, '');
  const value = Number(cleaned);
  if (!band || !/^\d{1,5}(\.\d{1,3})?$/.test(cleaned) || value <= 0 || value > 10_000) return { ok: false, error: `${band?.size ?? 'The size'} is a number of days above 0 and at most 10000.` };
  const before = bands[index - 1];
  const after = bands[index + 1];
  if (before && before.maxDays !== null && value <= before.maxDays) return { ok: false, error: `${band.size} must be above ${before.size} (${numberText(before.maxDays)} days).` };
  if (after && after.maxDays !== null && value >= after.maxDays) return { ok: false, error: `${band.size} must be below ${after.size} (${numberText(after.maxDays)} days).` };
  return { ok: true, value };
}

const percent = (fraction: number): number => Math.round(fraction * 100);
/** One threshold of the load colours, typed as a percentage and stored as a fraction. */
export function parseLoadBand(text: string, index: number, bands: readonly number[]): FieldParse<number> {
  const cleaned = text.trim().replace(/\s*%$/, '');
  const value = Number(cleaned);
  if (!/^\d{1,4}$/.test(cleaned) || value < 1 || value > 1000) return { ok: false, error: 'A limit is a whole percentage from 1 to 1000.' };
  const before = bands[index - 1];
  const after = bands[index + 1];
  if (before !== undefined && value <= percent(before)) return { ok: false, error: `This limit must be above the one before it (${percent(before)}%).` };
  if (after !== undefined && value >= percent(after)) return { ok: false, error: `This limit must be below the one after it (${percent(after)}%).` };
  return { ok: true, value: value / 100 };
}

export interface SettingField {
  /** The field's test id part and its key in the edit group. */
  id: string;
  label: string;
  hint?: string;
  editor: 'text' | 'select';
  options?: { value: string; label: string }[];
  initial: string;
  /** The stored value in words; the same function words the current value of a version conflict. */
  text: (doc: SettingsDoc) => string;
  parse: (text: string) => FieldParse<unknown>;
  key: keyof SettingsPatch;
  /** R3-UNDO: what the toast calls it, when the label alone does not say it. */
  saidAs?: string;
  /**
   * A field that is one entry of a list: the whole list with that entry changed. It is built from the settings as the page holds them when the write is
   * sent, not when the text was read, so another entry saved meanwhile is not put back.
   */
  merge?: (doc: SettingsDoc, value: number) => unknown;
  /** The colour the setting is about (a CSS value). */
  swatch?: string;
}
export interface SettingGroup { id: string; title: string; note?: string; fields: SettingField[] }

/** The colours of BR-LOAD-9 that each limit ends, in order; above the last limit is `critical`. */
const LOAD_LIMITS = ['light', 'under', 'full', 'heavy', 'over'];

export function settingGroups(doc: SettingsDoc, zones: readonly string[]): SettingGroup[] {
  const whole = (id: string, key: 'windowMonths' | 'dependencySoonDays', label: string, unit: string, max: number, hint: string): SettingField => ({
    id, key, label, hint, editor: 'text', initial: String(doc[key]), text: (d) => `${d[key]} ${unit}`, parse: (text) => parseWhole(text, label, 1, max),
  });
  return [
    { id: 'app', title: 'Application', fields: [
      { id: 'name', key: 'installationName', label: 'Installation name', hint: 'Shown beside Project Planner at the top. Empty shows nothing.', editor: 'text', initial: doc.installationName ?? '', text: (d) => d.installationName ?? 'Not set', parse: (text) => ({ ok: true, value: text.trim() === '' ? null : text.trim() }) },
      { id: 'timezone', key: 'timezone', label: 'Time zone', hint: 'Decides which day is today.', editor: 'select', options: [...new Set([doc.timezone, 'UTC', ...zones])].sort().map((zone) => ({ value: zone, label: zone })), initial: doc.timezone, text: (d) => d.timezone, parse: (text) => ({ ok: true, value: text }) },
      { id: 'units', key: 'unitDisplay', label: 'Show work in', hint: 'Each person can choose another unit in the user menu.', editor: 'select', options: ['days', 'hours'].map((value) => ({ value, label: labelOf('settings.unitDisplay', value) })), initial: doc.unitDisplay, text: (d) => labelOf('settings.unitDisplay', d.unitDisplay), parse: (text) => ({ ok: true, value: text }) },
      { id: 'jira', key: 'jiraBaseUrl', label: 'Jira address', hint: 'Only turns Jira keys into links.', editor: 'text', initial: doc.jiraBaseUrl ?? '', text: (d) => d.jiraBaseUrl ?? 'Not set', parse: parseJira },
    ] },
    { id: 'calendar', title: 'Plan', fields: [
      { id: 'fiscal', key: 'fiscalYearStartMonth', label: 'Fiscal year starts in', hint: `The quarters are now ${quartersText(doc.fiscalYearStartMonth)}.`, editor: 'select', options: MONTHS.map((name, index) => ({ value: String(index + 1), label: name })), initial: String(doc.fiscalYearStartMonth), text: (d) => MONTHS[d.fiscalYearStartMonth - 1] ?? '', parse: (text) => parseWhole(text, 'The month', 1, 12) },
      whole('window', 'windowMonths', 'Months shown', 'months', 36, 'The length of the plan window, from the month of today.'),
      { id: 'hours', key: 'hoursPerDay', label: 'Hours per day', hint: 'Turns hours into days of work.', editor: 'text', initial: numberText(doc.hoursPerDay), text: (d) => `${numberText(d.hoursPerDay)} hours`, parse: parseHours },
      whole('soon', 'dependencySoonDays', 'Dependency due soon', 'days', 365, 'A dependency needed within this many days counts as due soon.'),
    ] },
    { id: 'sizes', title: 'Sizes', note: 'The most days of work each size holds. XL is everything above L. A size is only a label for the days.', fields: doc.sizeBands.flatMap((band, index): SettingField[] => (band.maxDays === null ? [] : [{
      id: `size-${band.size.toLowerCase()}`, key: 'sizeBands', label: band.size, saidAs: `Size ${band.size}`, editor: 'text', initial: numberText(band.maxDays), text: (d) => `up to ${numberText(d.sizeBands[index]?.maxDays)} days`, parse: (text) => parseSizeBand(text, index, doc.sizeBands), merge: (d, value) => d.sizeBands.map((row, at) => (at === index ? { ...row, maxDays: value } : row)),
    }])) },
    { id: 'load', title: 'Load colours', note: 'Where each colour on the People page ends, as a share of the working days a person is available. Above the last limit is a sixth colour. The legend on that page follows these limits. Over-allocated always means above 110%.', fields: doc.loadBands.map((limit, index): SettingField => ({
      id: `load-${index + 1}`, key: 'loadBands', label: `Colour ${index + 1} ends at`, saidAs: `The end of load colour ${index + 1}`, swatch: `var(--pp-heat-${LOAD_LIMITS[index] ?? 'critical'})`, editor: 'text', initial: String(percent(limit)), text: (d) => `${percent(d.loadBands[index] ?? 0)}%`, parse: (text) => parseLoadBand(text, index, doc.loadBands), merge: (d, value) => d.loadBands.map((row, at) => (at === index ? value : row)),
    })) },
  ];
}

export const settingsPatch = (doc: SettingsDoc, field: Pick<SettingField, 'key' | 'merge'>, value: unknown): SettingsPatch => ({ [field.key]: field.merge ? field.merge(doc, value as number) : value }) as SettingsPatch;
export const settingsOperation = (doc: Pick<SettingsDoc, 'version'>, patch: SettingsPatch): PreviewOp[] => [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: doc.version, data: { ...patch } }];
/** Whether the write would change nothing. */
export const sameSetting = (doc: SettingsDoc, field: Pick<SettingField, 'key' | 'merge'>, value: unknown): boolean => JSON.stringify(doc[field.key as keyof SettingsDoc]) === JSON.stringify(settingsPatch(doc, field, value)[field.key]);

type Impact = NonNullable<PreviewData['impact']>;
const NAMED = 3;
/** What a settings change does besides End dates: sizes that change and people whose load colour changes. */
export function settingsSentences(impact: Pick<Impact, 'sizeBandChanges'> & { load: Pick<Impact['load'], 'changedCells'> } | null): string[] {
  if (impact === null) return [];
  const sentences: string[] = [];
  const sizes = impact.sizeBandChanges;
  if (sizes.length > NAMED) sentences.push(`${sizes.length} projects change size`);
  else if (sizes.length > 0) sentences.push(sizes.map((change) => `${change.projectKey} ${change.before ?? 'no size'} → ${change.after ?? 'no size'}`).join('; '));
  const people = new Set(impact.load.changedCells.filter((cell) => cell.bandBefore !== cell.bandAfter).map((cell) => cell.personId)).size;
  if (people > 0) sentences.push(`Load colours change for ${people} ${people === 1 ? 'person' : 'people'}`);
  return sentences;
}
