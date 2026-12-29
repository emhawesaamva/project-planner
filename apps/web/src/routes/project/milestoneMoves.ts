// OWN-D62, OWN-D80: "move a milestone to its planned date". The server works the date out (`plan.project` gives every milestone its
// `plannedDate`, the forecast of OWN-D95: the working day its tasks that are not done end, counted as the End date is, from the later of the
// project's start and today); the page offers it where it differs from the milestone's date and writes the chosen ones in ONE change
// set (`changes.apply`), so "Move all" is one step to undo. A move pins the milestone; "Back to calculated" is the reverse.
import { api, unwrap } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { Written } from '../../api/writes.ts';
import { once } from '../../components/entry/attempt.ts';
import { unknownText } from '../../components/entry/failure.ts';
import { formatDate } from '../../dates.ts';

export interface PlannedMove { id: string; version: number; name: string; from: string | null; to: string }

interface DatedMilestone { id: string; kind: string; name: string; date: string | null; status: string }
export interface PlannedMilestone { id: string; version: number; taskIds: readonly string[]; plannedDate: string | null }

/**
 * The milestones a move is offered for: not done, with a planned date that differs from the date they hold (or with no date entered). In the order given.
 * One that no task leads to is left out: its planned date is only the date of the milestone before it, so a move would pull a dated gate onto that one.
 */
export function plannedMoves(milestones: readonly DatedMilestone[], planned: readonly PlannedMilestone[] | undefined): PlannedMove[] {
  const byId = new Map((planned ?? []).map((m) => [m.id, m] as const));
  const out: PlannedMove[] = [];
  for (const m of milestones) {
    const plan = byId.get(m.id);
    if (m.kind !== 'milestone' || m.status === 'done' || !plan || plan.taskIds.length === 0 || plan.plannedDate === null || plan.plannedDate === m.date) continue;
    out.push({ id: m.id, version: plan.version, name: m.name, from: m.date, to: plan.plannedDate });
  }
  return out;
}

/** The reason recorded with the change set, so the history says what happened. */
export function moveReason(moves: readonly PlannedMove[]): string {
  const first = moves[0];
  if (moves.length === 1 && first) return `Milestone "${first.name}" pinned to its planned date, ${formatDate(first.to)}.`.slice(0, 500);
  return `${moves.length} milestones pinned to their planned dates.`;
}

/** OWN-D171: with a key, as every change set (`attempt.ts`): the same pins sent again after a lost answer get that answer, not a version conflict with themselves. */
export async function applyPlannedMoves(moves: readonly PlannedMove[]): Promise<Written> {
  const body = { reason: moveReason(moves), operations: moves.map((move) => ({ op: 'update', entity: 'milestones', id: move.id, expectedVersion: move.version, data: { date: move.to } })) };
  return once(JSON.stringify(body), undefined, ({ key }) => unwrap(api.POST('/changes', { params: { header: { 'Idempotency-Key': key } }, body: body as never })));
}

/** The refusal of a move in plain words. */
export function moveFailure(error: unknown): string {
  if (!(error instanceof ApiError)) return 'The milestones could not be pinned. Try again.';
  const unknown = unknownText(error, 'pinned', '', 'try again if the page still offers it: it is pinned only once.');
  if (unknown !== null) return unknown;
  switch (error.status) {
    case 401: return 'Your session ended. Sign in again, then try again.';
    case 403: return 'You do not have permission to move milestones.';
    case 404: return 'A milestone no longer exists. Reload the page.';
    case 409: return 'The plan changed since this page was read. Nothing was pinned. The page has the new dates now; try again.';
    case 429: return 'Too many requests. Nothing was pinned. Wait a moment, then try again.';
    default: return 'The milestones could not be pinned. Nothing was changed.';
  }
}
