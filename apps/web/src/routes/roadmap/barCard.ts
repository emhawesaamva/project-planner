// R3-COMFORT (OWN-D142, UI-718, P06-AC-13): what the hover card of a project bar says. Pure logic only: every value is one `plan.roadmap` already sent, in the
// words of the expanded block (`infoLines`); nothing is asked for and nothing is worked out here.
import { formatDate, sourcedDate, weekdayDate } from '../../dates.ts';
import { labelOf } from '../../components/labels.ts';
import { lateByText } from '../late.ts';
import { markDate, missingWords, personAmount, scopeValue } from './gantt.ts';
import type { InfoContext, RoadmapProject } from './gantt.ts';

/** So many people are named; the rest are counted, so the card never has to scroll. */
export const CARD_PEOPLE = 8;

export interface CardFact { key: string; label: string; values: string[] }
export interface CardContent { title: string; status: string; facts: CardFact[] }

/** The rule of `plan.goals` and `plan.projects`: the earliest milestone that is not done and has a date, entered or calculated (OWN-D80). */
function nextMilestone(project: RoadmapProject, today: string): string | null {
  const dated = project.milestones.flatMap((milestone) => { const { date, calculated } = markDate(milestone); return date === null || milestone.status !== 'upcoming' ? [] : [{ milestone, date, calculated }]; });
  dated.sort((a, b) => a.date.localeCompare(b.date) || a.milestone.number - b.milestone.number || a.milestone.id.localeCompare(b.milestone.id));
  const next = dated[0];
  if (!next) return null;
  return `${next.milestone.name}, ${sourcedDate(next.date, next.calculated)}${next.milestone.state === 'late' ? `, ${lateByText(next.date, today)}` : ''}`;
}

function endDate(project: RoadmapProject): string {
  const { schedule } = project;
  if (schedule.state === 'unscheduled') {
    const words = missingWords(schedule.missing);
    return words.length > 0 ? `No schedule: missing ${words.join(', ')}` : 'No schedule';
  }
  if (schedule.state === 'beyond-horizon') return 'Beyond the planning horizon';
  return schedule.finish === null ? 'None' : `${weekdayDate(schedule.finish)} (${schedule.finishSource})`;
}

export function cardContent(project: RoadmapProject, context: InfoContext & { today: string }): CardContent {
  const { schedule } = project;
  const facts: CardFact[] = [];
  const add = (key: string, label: string, ...values: string[]) => { facts.push({ key, label, values }); };
  add('start', 'Start', project.type === 'work' && schedule.missing.includes('start') ? 'No start date' : weekdayDate(schedule.start));
  add('end', 'End date', endDate(project));
  if (schedule.state === 'scheduled' && schedule.durationWorkingDays !== null) add('days', 'Working days', String(schedule.durationWorkingDays));
  const scope = scopeValue(project, context);
  if (scope !== null) add('scope', 'Scope', scope);
  const people = project.people.map((person) => `${person.name} ${personAmount(person)}`);
  const more = people.length - CARD_PEOPLE;
  add('people', 'People', ...(people.length === 0 ? ['No one yet'] : more > 0 ? [...people.slice(0, CARD_PEOPLE), `and ${more} more`] : people));
  add('next', 'Next milestone', nextMilestone(project, context.today) ?? 'None');
  add('dependencies', 'Open dependencies', String(project.dependencies.filter((dependency) => dependency.status === 'open').length));
  return { title: project.displayName, status: `${labelOf('lifecycle', project.lifecycle)}, ${labelOf('health', project.health)}`, facts };
}

/** "3 people" on the control of a row: each person once, as its panel lists them. */
export function peopleCount(project: Pick<RoadmapProject, 'people'>): string {
  const count = new Set(project.people.map((person) => person.personId)).size;
  return count === 0 ? 'No people' : `${count} ${count === 1 ? 'person' : 'people'}`;
}

/** The End date line of the People panel. */
export const endLine = (project: RoadmapProject): string => {
  const { finish, finishSource, state } = project.schedule;
  return state === 'scheduled' && finish !== null ? `End date ${formatDate(finish)} (${finishSource})` : endDate(project);
};
