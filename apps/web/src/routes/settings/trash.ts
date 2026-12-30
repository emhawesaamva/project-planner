// Owner 2026-12-30: what the dialog of a permanent delete says. Pure text; every number and name in it is the server's dry run (`trash.get`).
import type { components } from '../../api/generated/schema';
import { ApiError } from '../../api/errors.ts';
import { entryFailure } from '../../components/entry/failure.ts';
import type { EntryFailure } from '../../components/entry/failure.ts';
import { countsText } from '../projects/deleteInfo.ts';

export type TrashRecord = components['schemas']['TrashGetData'];

const list = (names: readonly string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`);
/** At most ten names come; the number says when there are more. */
const named = (names: readonly string[], total: number): string => (total > names.length ? `${names.join(', ')} and ${total - names.length} more` : list(names));

/** What goes with a project outside it, one line each; none for a person, who is on nothing. */
export function elsewhereLines({ elsewhere }: Pick<TrashRecord, 'elsewhere'>): string[] {
  const { dependencies, dependencyProjects, windowsDeleted, windowsDeletedNames, windowsChanged } = elsewhere;
  return [
    ...(dependencies > 0 ? [`${dependencies === 1 ? '1 dependency of another project waits on it and is' : `${dependencies} dependencies of other projects wait on it and are`} deleted too, in: ${list(dependencyProjects)}${dependencyProjects.length === 10 ? ' (at most ten are named)' : ''}.`] : []),
    ...(windowsDeleted > 0 ? [`${windowsDeleted === 1 ? '1 calendar window is for this project alone and is' : `${windowsDeleted} calendar windows are for this project alone and are`} deleted too: ${named(windowsDeletedNames, windowsDeleted)}.`] : []),
    ...(windowsChanged > 0 ? [`${windowsChanged === 1 ? '1 calendar window that is also for other projects no longer names it' : `${windowsChanged} calendar windows that are also for other projects no longer name it`}.`] : []),
  ];
}

export function goesText(record: Pick<TrashRecord, 'kind' | 'holds'>): string {
  return record.kind === 'person' ? 'They are on no project, so nothing else is deleted.' : countsText(record.holds);
}
export const FOR_GOOD = 'This cannot be undone, and nothing of it can be restored.';
export const freeText = (kind: TrashRecord['kind']): string => (kind === 'project' ? 'Its key and title can be used again.' : 'Their name can be used again.');
export const HISTORY_STAYS = 'The history stays: the changes made before, with what they changed, and who deleted this and when.';

/** A refused permanent delete, in the words of what is so now. */
export function purgeFailure(error: unknown, kind: TrashRecord['kind']): EntryFailure {
  const say = (message: string, conflict = false): EntryFailure => ({ message, fields: {}, conflict, current: null });
  if (error instanceof ApiError) {
    if (error.status === 403) return say('Only the owner can delete permanently. Nothing was deleted.');
    if (error.status === 404) return say(`This ${kind} is no longer in Trash: already deleted permanently.`);
    if (error.errors?.some((item) => item.code === 'trash.not_in_trash')) return say(`This ${kind} is no longer in Trash: already restored. Nothing was deleted.`);
    if (error.code === 'in_use') return say('This person is still on a project or named by a dependency, so nothing was deleted.');
  }
  const failure = entryFailure(error, { noun: kind, action: 'delete' });
  return failure.conflict ? { ...failure, message: `This ${kind} changed since you opened this. Nothing was deleted. Check what goes with it now, then delete it again.` } : failure;
}
