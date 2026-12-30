// R4-HANDOVER (OWN-D152, OWN-D155, OWN-D156, UI-712): the hand-over PER PROJECT. One person's work on one project goes to another person, at once: the
// allocation, the role and the open dependencies the person owns; the person leaves the project. When the other person is on the project already the two
// allocations are added up, capped at 100%. Pure logic only (no React, no I/O): the operations of the one change set and the words of the dialog. What
// the hand-over does to the End date and to the load is the server's dry run of the same operations, never worked out here.
import { copyOfStored, membersCut } from '@pp/schema/sent-text';
import { formatMonth, serverText } from '../../dates.ts';
import { cutLine } from '../../components/entry/cutLine.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/preview.ts';
import { previewText } from '../../components/entry/preview.ts';
import { allocationText } from '../project/assignmentForm.ts';
import type { Assignment, Dependency } from '../project/project.ts';
import { loadSentence } from '../project/statusInfo.ts';

export interface HandoverPerson { id: string; name: string; kind: string; active: boolean; deletedAt?: string | null }
export interface HandoverSource { assignments: readonly Assignment[]; dependencies: readonly Pick<Dependency, 'id' | 'version' | 'title' | 'ownerId' | 'status'>[] }

/** The most one person's allocation on one project can be. */
export const ALLOCATION_MAX = 100;
const round = (value: number): number => Math.round(value * 100) / 100;
/** The allocations of the rows together; null when none of them has one. */
const total = (rows: readonly Pick<Assignment, 'allocationPercent'>[]): number | null => {
  const set = rows.flatMap((row) => (row.allocationPercent === null ? [] : [row.allocationPercent]));
  return set.length === 0 ? null : round(set.reduce((sum, value) => sum + value, 0));
};
const isOpen = (dependency: Pick<Dependency, 'status'>): boolean => dependency.status === 'open' || dependency.status === 'conflict';

export interface HandoverPlan {
  operations: PreviewOp[];
  /** The receiver was on the project already: the allocations are added up and the leaver's row is deleted. */
  merged: boolean;
  /** The leaver's allocation, the receiver's before, both together, and what the receiver has afterwards (the sum, at most 100). */
  allocation: { leaver: number | null; receiver: number | null; sum: number | null; after: number | null; capped: boolean };
  /** The role the receiver has afterwards; `dropped` is the leaver's role when the receiver keeps their own. */
  role: { after: string | null; from: 'leaver' | 'receiver' | 'none'; dropped: string | null };
  /** The open dependencies of the project the leaver owns: they get the receiver as owner. */
  dependencies: Pick<Dependency, 'id' | 'title'>[];
  /** The leaver's dependencies that are resolved or superseded: they keep their owner. */
  kept: number;
  /** Owner 2026-12-30: said when the role that is sent for the receiver loses characters (`cutLine`); a role that stays on its row is not sent. */
  cut: string | null;
}

/**
 * The change set of a hand-over; null when the leaver is not on the project (any more) or the two are one person.
 * - The receiver is not on the project: the leaver's row becomes the receiver's (the row keeps its allocation, role and place in the list).
 * - The receiver is on it: the leaver's row is deleted and the receiver's allocation becomes the sum, at most 100; the receiver keeps their own role
 *   and takes the leaver's only when they have none.
 * An older plan may hold one person twice on a project (OWN-D128): the leaver's rows count together and become one, the receiver's first row takes the sum.
 */
export function handoverPlan(source: HandoverSource, leaverId: string, receiverId: string): HandoverPlan | null {
  const mine = source.assignments.filter((row) => row.personId === leaverId);
  const theirs = source.assignments.filter((row) => row.personId === receiverId);
  const [first, ...rest] = mine;
  if (first === undefined || receiverId === '' || receiverId === leaverId) return null;
  const leaver = total(mine);
  const receiver = total(theirs);
  const sum = leaver === null && receiver === null ? null : round((leaver ?? 0) + (receiver ?? 0));
  const after = sum === null ? null : Math.min(ALLOCATION_MAX, sum);
  const leaverRole = mine.find((row) => row.role !== null)?.role ?? null;
  const operations: PreviewOp[] = [];
  const drop = (row: Assignment): PreviewOp => ({ op: 'delete', entity: 'assignments', id: row.id, expectedVersion: row.version });
  let role: HandoverPlan['role'];
  const [keep, ...others] = theirs;
  if (keep === undefined) {
    for (const row of rest) operations.push(drop(row));
    operations.push({
      op: 'update', entity: 'assignments', id: first.id, expectedVersion: first.version,
      data: { personId: receiverId, ...(after === first.allocationPercent ? {} : { allocationPercent: after }), ...(leaverRole === first.role ? {} : { role: copyOfStored(leaverRole) }) },
    });
    role = { after: leaverRole, from: leaverRole === null ? 'none' : 'leaver', dropped: null };
  } else {
    for (const row of mine) operations.push(drop(row));
    const own = theirs.find((row) => row.role !== null)?.role ?? null;
    role = own !== null ? { after: own, from: 'receiver', dropped: leaverRole !== null && leaverRole !== own ? leaverRole : null } : { after: leaverRole, from: leaverRole === null ? 'none' : 'leaver', dropped: null };
    // the receiver's other rows (an older plan) stay as they are: the first one takes what is left of the sum
    const elsewhere = total(others) ?? 0;
    const allocation = after === null ? null : round(Math.max(0, after - elsewhere));
    const data = { ...(allocation === keep.allocationPercent ? {} : { allocationPercent: allocation }), ...(keep.role === null && own === null && leaverRole !== null ? { role: copyOfStored(leaverRole) } : {}) }; // OWN-D176: a copy of a stored text
    if (Object.keys(data).length > 0) operations.push({ op: 'update', entity: 'assignments', id: keep.id, expectedVersion: keep.version, data });
  }
  const owned = source.dependencies.filter((dependency) => dependency.ownerId === leaverId);
  const moving = owned.filter(isOpen);
  for (const dependency of moving) operations.push({ op: 'update', entity: 'dependencies', id: dependency.id, expectedVersion: dependency.version, data: { ownerId: receiverId } });
  return {
    operations, merged: keep !== undefined,
    allocation: { leaver, receiver, sum, after, capped: sum !== null && sum > ALLOCATION_MAX },
    role,
    dependencies: moving.map(({ id, title }) => ({ id, title })),
    kept: owned.length - moving.length,
    cut: operations.some((operation) => operation.op === 'update' && 'role' in operation.data) ? cutLine(membersCut({ role: leaverRole }).map(() => 'the role')) : null,
  };
}

const KIND_WORD: Readonly<Record<string, string>> = { stakeholder: 'stakeholder', consultant: 'consultant', placeholder: 'placeholder', 'project-manager': 'project manager' };

/**
 * The people a hand-over can go to: active, not deleted, not the leaver, by name. One who is on the project already is marked, with the allocation
 * they have and the one they would have.
 */
export function receiverOptions(people: readonly HandoverPerson[], source: HandoverSource, leaverId: string): { value: string; label: string }[] {
  return people
    .filter((person) => person.active && !person.deletedAt && person.id !== leaverId)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((person) => {
      const plan = handoverPlan(source, leaverId, person.id);
      const kind = KIND_WORD[person.kind];
      const notes = [
        ...(kind === undefined ? [] : [kind]),
        ...(plan?.merged ? [`on this project: ${plan.allocation.receiver === null ? 'no allocation' : allocationText(plan.allocation.receiver)} now, ${plan.allocation.after === null ? 'no allocation' : allocationText(plan.allocation.after)} after`] : []),
      ];
      return { value: person.id, label: notes.length === 0 ? person.name : `${person.name} (${notes.join('; ')})` };
    });
}

const some = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');
const percent = (value: number | null): string => (value === null ? 'no allocation' : allocationText(value));

export interface Names { leaver: string; receiver: string; leaverKind: string; receiverKind: string }

/** What moves, in plain words, before anything is asked of the server: the allocation, the role, the dependencies, and what becomes of the leaver. */
export function moveLines(plan: HandoverPlan, names: Names): { key: string; text: string }[] {
  const { leaver, receiver } = names;
  const a = plan.allocation;
  const allocation = !plan.merged
    ? (a.leaver === null ? `${leaver} has no allocation on this project, so ${receiver} gets none.` : `${receiver} gets ${leaver}'s ${percent(a.after)}.`)
    : a.sum === null ? `Neither has an allocation on this project, so ${receiver} has none.`
      : a.capped ? `${leaver}'s ${percent(a.leaver)} and ${receiver}'s ${percent(a.receiver)} make ${percent(a.sum)}. One person's allocation on a project is at most 100%, so ${receiver} gets 100%.`
        : `${leaver}'s ${percent(a.leaver)} is added to ${receiver}'s ${percent(a.receiver)}: ${receiver} gets ${percent(a.after)}.`;
  const r = plan.role;
  const role = r.from === 'none' ? `${leaver} has no role on this project.`
    : r.from === 'leaver' ? `${receiver} takes the role "${r.after ?? ''}".`
      : `${receiver} keeps the role "${r.after ?? ''}"${r.dropped === null ? '' : `; ${leaver}'s role "${r.dropped}" is not kept`}.`;
  const count = plan.dependencies.length;
  const dependencies = count === 0 ? `${leaver} owns no open dependency of this project.` : `${receiver} becomes the owner of ${count === 1 ? 'the open dependency' : `the ${count} open dependencies`} ${leaver} owns on this project: ${some(plan.dependencies.map((one) => one.title))}.`;
  const kept = plan.kept === 0 ? '' : ` ${plan.kept === 1 ? '1 dependency that is resolved or superseded keeps' : `${plan.kept} dependencies that are resolved or superseded keep`} ${leaver} as owner.`;
  return [
    { key: 'allocation', text: `Allocation: ${allocation}` },
    { key: 'role', text: `Role: ${role}` },
    { key: 'dependencies', text: `Dependencies: ${dependencies}${kept}` },
    { key: 'leaver', text: `${leaver} is removed from this project, at once. Other projects are not touched.` },
  ];
}

/**
 * OWN-D151: a stakeholder has no capacity and carries no load, and the server says nothing about it any more. So the dialog says, in a sentence, whether the
 * allocation that moves counts for anything. What that does to the End date and the load is said by the server's lines alone (OWN-D166): an event has entered
 * dates, and a receiver who has 100% already gets nothing. Null when neither is a stakeholder.
 */
export function stakeholderLine(plan: HandoverPlan, names: Names): string | null {
  const from = names.leaverKind === 'stakeholder';
  const to = names.receiverKind === 'stakeholder';
  const { leaver, receiver } = names;
  if (!from && !to) return null;
  const moved = plan.allocation.leaver;
  const below = 'The lines below say what happens to the End date and the load.';
  if (from && to) return `${leaver} and ${receiver} are both stakeholders. A stakeholder has no capacity, so the allocation counts for nothing before and after: the End date does not move for it.`;
  if (to) {
    return moved === null || moved === 0
      ? `${receiver} is a stakeholder. A stakeholder has no capacity and carries no load, so nothing is added to the work on this project.`
      : `${receiver} is a stakeholder. A stakeholder has no capacity and carries no load, so the ${percent(plan.allocation.after)} is listed and counts for nothing. ${below}`;
  }
  if (moved === null || moved === 0) return `${leaver} is a stakeholder and has no allocation here, so no work moves: the role and the dependencies do.`;
  const added = round((plan.allocation.after ?? 0) - (plan.allocation.receiver ?? 0));
  const counted = `${leaver} is a stakeholder, so their ${percent(moved)} counted for nothing.`;
  if (added <= 0) return `${counted} ${receiver} has ${percent(plan.allocation.receiver)} on this project already and gets no more, so no work is added.`;
  return `${counted} With ${receiver} ${added === moved ? 'it' : `${percent(added)} of it`} counts, at the capacity ${receiver} has. ${below}`;
}

type Cell = NonNullable<PreviewData['impact']>['load']['changedCells'][number];
const listed = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`);
/** So many months are named; the rest is counted. */
const MONTHS_NAMED = 6;

/** The months in which the receiver is over-allocated after the hand-over (above 110%, BR-LOAD-9), as the server marks them; null when there is none. */
export function overLine(cells: readonly Pick<Cell, 'personId' | 'ym' | 'overAfter' | 'overBefore'>[], receiverId: string, receiver: string): string | null {
  const over = cells.filter((cell) => cell.personId === receiverId && cell.overAfter).sort((a, b) => (a.ym < b.ym ? -1 : 1));
  if (over.length === 0) return null;
  const fresh = over.filter((cell) => !cell.overBefore).length;
  const months = over.slice(0, MONTHS_NAMED).map((cell) => formatMonth(cell.ym));
  const more = over.length - months.length;
  return `${receiver} would be over-allocated (above 110%) in ${listed(more > 0 ? [...months, `${more} more ${more === 1 ? 'month' : 'months'}`] : months)}${fresh === over.length ? '' : fresh === 0 ? ', as now' : `; ${fresh} of them ${fresh === 1 ? 'is' : 'are'} new`}.`;
}

/** What the server's dry run says: the End date of this project (and of others that move), whose load changes, the over-allocated months, its warnings. */
export function resultLines(preview: Pick<PreviewData, 'valid' | 'sideEffects' | 'impact' | 'warnings'>, projectId: string, receiverId: string, receiver: string): { key: string; text: string }[] {
  if (!preview.valid || preview.impact === null) return [];
  const warnings = [...new Set(preview.warnings.map((warning) => serverText(warning.message)))];
  const over = overLine(preview.impact.load.changedCells, receiverId, receiver);
  return [
    { key: 'end', text: previewText(preview, projectId) },
    { key: 'load', text: loadSentence(preview.impact.load.changedCells) },
    ...(over === null ? [] : [{ key: 'over', text: over }]),
    ...warnings.map((text, at) => ({ key: `warning-${at}`, text })),
  ];
}

/** The refusals of the dry run, each once, in the server's words. */
export const refusalText = (errors: readonly { message: string }[] | undefined, detail: string): string => [...new Set((errors ?? []).map((error) => serverText(error.message)))].join(' ') || serverText(detail) || 'The server did not accept this hand-over.';

export const handedOverSaid = (leaver: string, receiver: string): string => `Handed over from ${leaver} to ${receiver}.`;
