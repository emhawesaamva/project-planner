// P2 (OWN-D69): a form waits for the choice lists it depends on. While a list is loading, or could not be loaded, its field shows one choice (the
// value it already has), so nothing can be dropped or replaced, and the form cannot be saved. Pure logic only (no React, no I/O).

export interface ListLoad {
  state: 'ready' | 'loading' | 'failed';
  /** The list in plain words, in the plural: "target milestones". */
  noun: string;
  reload: () => void;
}

interface ListQuery { data: unknown; isPending: boolean; isError: boolean; refetch: () => unknown }
interface Option { value: string; label: string }

/** Of a query: a list that was read once stays usable while it is read again, also when that fails (OWN-D17). No query: nothing to wait for. */
export function listLoad(query: ListQuery | undefined, noun: string): ListLoad {
  const state = query === undefined || query.data !== undefined ? 'ready' : query.isPending ? 'loading' : query.isError ? 'failed' : 'ready';
  return { state, noun, reload: () => void query?.refetch() };
}

/** The choices a select shows. A stored value that is not in a loaded list is named as such: a select would otherwise show its first choice for it. */
export function shownOptions(options: readonly Option[], value: string, list?: ListLoad): readonly Option[] {
  if (list && list.state !== 'ready') return [{ value, label: list.state === 'loading' ? 'Loading…' : 'Not loaded' }];
  return value === '' || options.some((option) => option.value === value) ? options : [...options, { value, label: 'Current choice (not in this list)' }];
}

/** The fields whose list is not there; a failed one first, because it needs the planner. */
export function waitingFor<F extends { list?: ListLoad }>(fields: readonly F[]): F[] {
  return [...fields.filter((field) => field.list?.state === 'failed'), ...fields.filter((field) => field.list?.state === 'loading')];
}

export const failedText = (list: ListLoad): string => `The ${list.noun} could not be loaded.`;

/** Why Save does nothing now; null when it may be used. */
export function blockedText(fields: readonly { list?: ListLoad }[]): string | null {
  const waiting = waitingFor(fields);
  if (waiting.length === 0) return null;
  const nouns = [...new Set(waiting.map((field) => field.list?.noun ?? ''))];
  const names = nouns.length === 1 ? nouns[0] : `${nouns.slice(0, -1).join(', ')} and ${nouns.at(-1)}`;
  return waiting[0]?.list?.state === 'failed' ? `You cannot save until the ${names} have loaded. Choose Try again, or cancel.` : `You can save when the ${names} have loaded.`;
}
