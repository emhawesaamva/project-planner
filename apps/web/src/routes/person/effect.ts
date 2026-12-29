// OWN-D141: what a changed allocation does to one person's load, in words, from the server's preview (OWN-D123). Pure.
import { loadSentence, viewSentences } from '../team/capacityForm.ts';
import type { LoadImpact, LoadView } from '../team/capacityForm.ts';

type Impact = Pick<LoadImpact, 'changedCells' | 'overAllocatedBefore' | 'overAllocatedAfter'>;

/** The months of this person that change, whether they become or stop being over-allocated (the server's rule, OWN-D74), and how many other people change. */
export function ownLoadSentences(load: Impact, person: { id: string; name: string }): string[] {
  const own = load.changedCells.filter((cell) => cell.personId === person.id);
  const others = new Set(load.changedCells.filter((cell) => cell.personId !== person.id).map((cell) => cell.personId)).size;
  const [before, after] = [load.overAllocatedBefore.includes(person.id), load.overAllocatedAfter.includes(person.id)];
  return [
    own.length === 0 ? `No load changes for ${person.name}` : loadSentence({ changedCells: own }),
    ...(before && !after ? [`${person.name} is no longer over-allocated`] : !before && after ? [`${person.name} becomes over-allocated`] : []),
    ...(others === 0 ? [] : [`The load of ${others} other ${others === 1 ? 'person' : 'people'} changes too`]),
  ];
}

/** What the preview line of an allocation says before the End dates. `view`: the months and the filters of the table the figures are shown in. */
export const allocationSentences = (load: LoadImpact | null | undefined, person: { id: string; name: string }, view: LoadView): string[] => (load ? [...ownLoadSentences(load, person), ...viewSentences(load, view)] : []);
