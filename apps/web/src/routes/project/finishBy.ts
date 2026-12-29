// R3-ASSIST (OWN-D145, UI-364): the words of the finish-by drawer and the change each answer stands for. The figures are the server's (`plan.finishBy`); nothing
// is worked out here (OWN-D123). No word about being late or having days to spare (OWN-D4), and no deadline.
import { formatDate, weekdayDate } from '../../dates.ts';
import type { PreviewOp } from '../../components/entry/index.ts';
import type { components } from '../../api/generated/schema';
import { effortWords, peopleText } from './project.ts';
import type { ProjectDoc, UnitContext } from './project.ts';

export type FinishByAnswer = components['schemas']['PlanFinishByData'];
export type AnswerKind = 'people' | 'scope' | 'start';
/** One card: the figure, what it means, and, when it is not possible, why (`lines` is empty then). */
export interface AnswerCard { kind: AnswerKind; title: string; possible: boolean; main: string; lines: string[] }

const list = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`);
const TITLES: Record<AnswerKind, string> = { people: 'More people', scope: 'Less scope', start: 'Earlier start' };
/** Up to this many of what holds the End date are named; more are counted. */
export const HELD_NAMED = 3;

export const questionText = (date: string): string => `What would it take to finish by ${formatDate(date)}?`;
const enoughText = (possible: number): string => (possible === 3 ? 'Each of these is enough on its own.' : possible === 2 ? 'Two of these are possible, and each is enough on its own.' : possible === 1 ? 'One of these is possible, and it is enough on its own.' : 'None of these is possible.');
/** The sentence under the question. */
export function endText(answer: FinishByAnswer): string {
  const end = answer.finish === null ? 'The End date is beyond the planning horizon.' : `The End date is ${formatDate(answer.finish)}.`;
  return answer.already ? `${end} It already finishes by ${formatDate(answer.date)}.` : `${end} ${enoughText([answer.morePeople, answer.lessScope, answer.earlierStart].filter((one) => one?.possible === true).length)}`;
}

function heldText(answer: FinishByAnswer): string {
  const named = answer.heldBy.slice(0, HELD_NAMED).map((hold) => (hold.kind === 'milestone' ? `milestone "${hold.name}" is dated ${formatDate(hold.date)}` : `wait "${hold.name}" ends ${formatDate(hold.date)}`));
  const more = answer.heldBy.length - named.length;
  return list([...named, ...(more > 0 ? [`${more} more ${more === 1 ? 'date is' : 'dates are'} later too`] : [])]);
}

type More = Extract<NonNullable<FinishByAnswer['morePeople']>, { possible: true }>;
/**
 * Whether the people now on the project can give it. OWN-D150 (c): someone who is above 110% already is named, and then the sentence does not say that nobody
 * goes above it: the others can give it, or they cannot.
 */
export function limitText(more: Pick<More, 'withinLimit' | 'overNow'>): string {
  const over = more.overNow.map((person) => person.name);
  if (over.length === 0) return more.withinLimit ? 'The people on it now can give this without anyone going above 110% in a month.' : 'The people on it now cannot give this: someone would go above 110% in a month, or above 100% of this project.';
  const already = `${list(over)} ${over.length === 1 ? 'is' : 'are'} above 110% in a month already and can give no more.`;
  return more.withinLimit ? `${already} The others on it now can give this, and nobody else goes above 110%.` : `${already} The others on it now cannot give this: someone else would go above 110% in a month, or above 100% of this project.`;
}

type Reason = Extract<NonNullable<FinishByAnswer['morePeople']>, { possible: false }>['reason'];
export function whyNot(reason: Reason, kind: AnswerKind, answer: FinishByAnswer): string {
  const by = formatDate(answer.date);
  switch (reason) {
    case 'held': return `Not possible: ${heldText(answer)}, after ${by}.${kind === 'start' ? ' No start from today on changes that.' : ''}`;
    case 'no_work_left': return 'Not possible: no work is left on this project.';
    case 'no_days': return `Not possible: the first day to work on it is ${formatDate(answer.anchor)}, after ${by}.`;
    case 'no_capacity': return `Not possible: the people on it have no capacity up to ${by}.`;
    case 'counts_from_today': return 'Not possible: the work left is already counted from today, so an earlier start changes nothing.';
    case 'before_today': return 'Not possible: it would have to start before today.';
  }
}

/** The three cards, in the order of the question; none when the project already finishes by the date. `carries`: dated milestones or waits go with the start. */
export function answerCards(answer: FinishByAnswer, units: UnitContext, carries: boolean): AnswerCard[] {
  const { morePeople, lessScope, earlierStart } = answer;
  if (answer.already || morePeople === null || lessScope === null || earlierStart === null) return [];
  const card = (kind: AnswerKind, found: { possible: true } | { possible: false; reason: Reason }, main: () => string, lines: () => string[]): AnswerCard => (
    { kind, title: TITLES[kind], possible: found.possible, main: found.possible ? main() : whyNot(found.reason, kind, answer), lines: found.possible ? lines() : [] }
  );
  const percent = (value: number): string => `${Math.round(value * 10) / 10}%`;
  const ends = (finish: string): string => `It would finish on ${formatDate(finish)}.`;
  return [
    // OWN-D150 (c): the figure now is an average over the days up to the date; it is called one when the page's People figure, that of the first day, differs
    card('people', morePeople, () => (morePeople.possible ? `${peopleText(morePeople.peopleNeeded)} instead of ${peopleText(morePeople.peopleNow).replace(/ .*/, '')}${peopleText(morePeople.peopleFirstDay) === peopleText(morePeople.peopleNow) ? '' : ' on average'}` : ''), () => (morePeople.possible ? [
      `From ${formatDate(answer.anchor)} on, that is allocations that add up to ${percent(morePeople.allocationNeeded)} instead of ${percent(morePeople.allocationNow)}. ${ends(morePeople.finish)}`,
      ...(peopleText(morePeople.peopleFirstDay) === peopleText(morePeople.peopleNow) ? [] : [`${peopleText(morePeople.peopleNow)} is the average up to ${formatDate(answer.date)}; on ${formatDate(answer.anchor)} it is ${peopleText(morePeople.peopleFirstDay)}, the figure of the People panel.`]),
      limitText(morePeople),
    ] : [])),
    card('scope', lessScope, () => (lessScope.possible ? `${effortWords(lessScope.remainingDays, units)} left to do instead of ${effortWords(answer.remainingDays, units)}` : ''), () => (lessScope.possible ? [
      `That is ${effortWords(lessScope.cutDays, units)} less, and a Scope of ${effortWords(lessScope.sizeDays, units)} instead of ${effortWords(answer.sizeDays, units)}. ${ends(lessScope.finish)}`,
      ...(answer.sizeSource === 'tasks' ? ['The Scope comes from the tasks, so the cut is made there.'] : []),
    ] : [])),
    card('start', earlierStart, () => (earlierStart.possible ? `Start ${weekdayDate(earlierStart.startDate)} instead of ${weekdayDate(answer.startDate)}` : ''), () => (earlierStart.possible ? [
      `This is the latest start that is early enough.${carries ? ' The dated milestones that are not done and the waits move with it.' : ''} ${ends(earlierStart.finish)}`,
    ] : [])),
  ];
}

/** The change an answer stands for, against the version it was worked out for; null when there is none to apply. The people and the tasks are for the planner to choose. */
export function applyOperation(kind: AnswerKind, answer: FinishByAnswer, project: Pick<ProjectDoc, 'remainingDays'>): PreviewOp[] | null {
  const update = (data: Record<string, unknown>): PreviewOp[] => [{ op: 'update', entity: 'projects', id: answer.projectId, expectedVersion: answer.projectVersion, data }];
  if (kind === 'start' && answer.earlierStart?.possible) return update({ startDate: answer.earlierStart.startDate });
  if (kind === 'scope' && answer.lessScope?.possible && answer.sizeSource === 'entered') return update({ sizeDays: answer.lessScope.sizeDays, ...(project.remainingDays === null ? {} : { remainingDays: answer.lessScope.remainingDays }) });
  return null;
}
