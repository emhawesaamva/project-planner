// P5 (OWN-D76): what a new start date does to the project's dated items, in plain words: before the save (the notice beside the field) and after it
// (the toast). WHICH items move, and to which dates, is the server's answer (`sideEffects` of `changes.preview`, or of the write): nothing is worked
// out again here. The page only adds the names, the reason an item stays, and the length of the move by the engine's own day count (BR-MOVE-1, BR-CARRY-7).
import { workingDayShift } from '@pp/engine/internal';
import { formatDate, serverText } from '../../dates.ts';
import type { PreviewData } from '../../components/entry/preview.ts';
import type { Milestone, ProjectDoc, Wait } from './project.ts';

export interface SideEffect { entity: string; id: string; field: string; before?: unknown; after?: unknown }
export interface StartItems { milestones: readonly Pick<Milestone, 'id' | 'kind' | 'name' | 'date' | 'status'>[]; waits: readonly Pick<Wait, 'id' | 'name' | 'startDate'>[] }
type Dated = Pick<ProjectDoc, 'type' | 'startDate'>;
export type CarryPreview = Pick<PreviewData, 'valid' | 'sideEffects'> & { errors: readonly { message: string }[]; warnings: readonly { code: string; message: string }[]; impact: { scheduleNotes: { added: readonly { code: string; milestoneId: string | null; text: string }[] } } | null };

/** Up to this many items are named one by one; more are counted, with the span of their dates. */
export const NAMED_MAX = 5;
export const NOT_CHECKED = 'What moves with the start could not be checked. While the box is ticked, open milestones and waits move with it.';
export const NOT_CHECKED_EVENT = 'What moves with the start could not be checked. While the box is ticked, the end date and open milestones move with it.';
export const carryLabel = (project: Pick<Dated, 'type'>): string => (project.type === 'event' ? 'Move the end date and milestones with the start' : 'Move the milestones and waits with the start');

/** OWN-D80: the carry is for entered dates; a milestone with none is worked out from the start and the tasks. */
export const CALCULATED_FOLLOW = 'Calculated milestones follow the tasks by themselves.';
const followText = (project: Pick<Dated, 'type'>, items: StartItems): string => (project.type === 'work' && items.milestones.some((m) => m.kind === 'milestone' && m.status !== 'done' && m.date === null) ? ` ${CALCULATED_FOLLOW}` : '');

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const list = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`);
const span = (dates: readonly string[]): string => { const sorted = [...dates].sort(); const [first, last] = [sorted[0] ?? '', sorted.at(-1) ?? '']; return first === last ? formatDate(first) : `${formatDate(first)} to ${formatDate(last)}`; };

/** Whether the editor offers the choice: decided by what is stored, never by what is typed, so the Tab order stays put (as OWN-D70). */
export function canCarry(project: Dated, items: StartItems): boolean {
  if (project.startDate === null) return false; // a first start date moves nothing
  return project.type === 'event' || items.waits.length > 0 || items.milestones.some((m) => m.kind === 'milestone' && m.status !== 'done' && m.date !== null);
}

interface Move { id: string; before: string; after: string }
interface Moves { milestones: Move[]; waits: Move[]; finish: Move[]; needs: number }
function movesOf(effects: readonly SideEffect[]): Moves {
  const of = (entity: string, field: string): Move[] => effects
    .filter((e) => e.entity === entity && e.field === field && typeof e.before === 'string' && typeof e.after === 'string' && e.before !== e.after)
    .map((e) => ({ id: e.id, before: e.before as string, after: e.after as string })).sort((a, b) => a.before.localeCompare(b.before));
  return { milestones: of('milestones', 'date'), waits: of('waits', 'startDate'), finish: of('projects', 'finishDate'), needs: of('dependencies', 'needBy').length };
}

/** "5 working days": an event moves by working days too (OWN-D150 (a): one rule with the Roadmap bar and Shift dates); null when there is no move. */
function shiftOf(project: Dated, start: string): { days: string; later: boolean } | null {
  if (project.startDate === null) return null;
  const n = workingDayShift(project.startDate, start);
  return n === 0 ? null : { days: count(Math.abs(n), 'working day'), later: n > 0 };
}

function movedText(moves: Moves, items: StartItems): string {
  const named = moves.milestones.length + moves.waits.length <= NAMED_MAX;
  const group = (rows: readonly Move[], noun: string, nameOf: (id: string) => string | undefined): string[] => {
    if (rows.length === 0) return [];
    if (!named) return [`${count(rows.length, noun)} (${span(rows.map((row) => row.before))} → ${span(rows.map((row) => row.after))})`];
    return rows.map((row) => { const name = nameOf(row.id); return `${noun}${name === undefined ? '' : ` "${name}"`} ${formatDate(row.before)} → ${formatDate(row.after)}`; });
  };
  return [
    ...moves.finish.map((row) => `end date ${formatDate(row.before)} → ${formatDate(row.after)}`),
    ...group(moves.milestones, 'milestone', (id) => items.milestones.find((m) => m.id === id)?.name),
    ...group(moves.waits, 'wait', (id) => items.waits.find((w) => w.id === id)?.name),
  ].join('; ');
}

/** The dated items the server did not move, with why: a done milestone, a deadline. */
function staysText(moves: Moves, items: StartItems): string {
  const moved = new Set(moves.milestones.map((row) => row.id));
  const left = items.milestones.filter((m) => m.date !== null && !moved.has(m.id) && (m.kind === 'deadline' || m.status === 'done'));
  if (left.length === 0) return '';
  if (left.length <= NAMED_MAX) return `Not moved: ${left.map((m) => (m.kind === 'deadline' ? `deadline "${m.name}"` : `milestone "${m.name}" (done)`)).join('; ')}.`;
  const deadlines = left.filter((m) => m.kind === 'deadline').length;
  return `Not moved: ${list([...(left.length > deadlines ? [count(left.length - deadlines, 'done milestone')] : []), ...(deadlines > 0 ? [count(deadlines, 'deadline')] : [])])}.`;
}

/** The notice beside the start date for the date typed, with the box ticked (`carry`) or not. */
export function carryNotice(preview: CarryPreview, project: Dated, start: string | null, items: StartItems, carry: boolean): string {
  if (!preview.valid) return preview.errors.length === 0 ? '' : `This cannot be saved: ${serverText(preview.errors[0]?.message ?? '')}`;
  const moves = movesOf(preview.sideEffects);
  if (!carry) {
    const notes = preview.impact?.scheduleNotes.added ?? [];
    const outside = notes.filter((note) => note.code === 'milestone.outside_project_dates' && items.milestones.some((m) => m.id === note.milestoneId)).map((note) => note.text);
    const waits = preview.warnings.filter((warning) => warning.code === 'wait.before_start').map((warning) => warning.message.replace(/\.$/, ''));
    const found = [...outside, ...waits].map(serverText);
    const after = found.length === 0 ? '' : ` Check afterwards: ${found.slice(0, NAMED_MAX).join('; ')}${found.length > NAMED_MAX ? `; and ${found.length - NAMED_MAX} more` : ''}.`;
    return `Only the start date changes. ${project.type === 'event' ? 'The end date and every milestone stay' : 'Every milestone and wait stays'} where ${project.type === 'event' ? 'they are' : 'it is'}.${followText(project, items)}${after}`;
  }
  const text = movedText(moves, items);
  if (text === '') return project.type === 'event' ? 'Nothing else moves.' : `No milestone or wait moves.${followText(project, items)}`;
  const shift = start === null ? null : shiftOf(project, start);
  const needs = moves.needs === 0 ? '' : ` ${count(moves.needs, 'needed-by date')} set to a milestone's date ${moves.needs === 1 ? 'follows' : 'follow'} it.`;
  const stays = staysText(moves, items);
  return `Moves with the start${shift === null ? '' : `, ${shift.days} ${shift.later ? 'later' : 'earlier'}`}: ${text}.${needs}${stays === '' ? '' : ` ${stays}`}${followText(project, items)}`;
}

/** The toast after the save: what the server moved, by its answer to the write. That holds entered dates only; the End date and calculated milestones follow the start by themselves (OWN-D178). */
export function carriedText(effects: readonly SideEffect[], project: Dated, start: string | null, carry: boolean): string {
  const moves = movesOf(effects);
  const parts = [...(moves.finish.length > 0 ? ['The end date'] : []), ...(moves.milestones.length > 0 ? [count(moves.milestones.length, 'milestone')] : []), ...(moves.waits.length > 0 ? [count(moves.waits.length, 'wait')] : [])];
  if (parts.length === 0) return carry ? (project.type === 'event' ? 'Start date saved. Nothing else moved.' : 'Start date saved. No other dates you entered were moved.') : `Start date saved. ${project.type === 'event' ? 'The end date and milestones' : 'The milestones and waits'} were not moved.`;
  const shift = start === null ? null : shiftOf(project, start);
  return `Start date saved. ${list(parts)} moved${shift === null ? '' : ` by ${shift.days}`}.`;
}
