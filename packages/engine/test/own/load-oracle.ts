// Owner 2026-12-29, the load audit: a second, independent calculation of a person's load, written from the rules and not from `load.ts`. It walks the plan
// one calendar day at a time and shares no code with the engine: its own calendar (JavaScript dates and a hand-written list of the 2026 to 2028 holidays),
// its own capacity lookup, its own End date walk. `load-audit.test.ts` runs both over every way a load can change, one by one and mixed, and compares them.
//
// The rules, as the oracle reads them:
//  1. A working day is Monday to Friday and not a holiday.
//  2. A person's capacity on a day is the percent of the last capacity row that starts on or before it (a row with no date counts from the beginning);
//     no row, or a row that is "not set", is 100 %. Capacity 0 is "not available".
//  3. Only a project in the plan counts: not deleted, and proposed, active or paused. A paused project loads no one.
//  4. Only a person who counts has a row: active and not a stakeholder, with an allocation (a number, 0 included) on a project in the plan.
//  5. An event claims the allocation on every working day from its start to its finish.
//  6. A work project needs a start, a size and someone who delivers work, or it claims nothing. Its work is walked from the first working day on or after the
//     later of its start and today that no wait covers: each working day outside a wait delivers allocation x capacity, summed over its people, until the
//     remaining work is used up. The last of those days is used only for the part that finishes the work, the same part for everyone. Later days claim nothing.
//     Work that is not finished within 1,305 walked days has no End date: the allocation is claimed with no end.
//  7. On a day a person is not available (capacity 0) nothing is claimed of them.
//  8. A month's figure is the claimed share of each working day, added up and divided by the days the person is there: the working days of the month on which their
//     capacity is above 0, each a whole day whatever the capacity (owner 2026-12-30, was: by every working day of the month). None: the figure is 0. The work in days is the same sum with
//     each day multiplied by the capacity. The available days are the capacities of the month's working days added up.
//  9. Over-allocated is a figure above 110.05, except for a project manager, who never is.
export interface OPerson { id: string; name: string; kind: string; active?: boolean; capacity: { from: string | null; percent: number | null }[] }
export interface OProject { id: string; key: string; type: 'work' | 'event'; lifecycle: string; startDate: string | null; finishDate: string | null; sizeDays: number | null; remainingDays: number | null; deletedAt?: string | null }
export interface OTask { id: string; projectId: string; effortDays: number | null; status: string; sortOrder?: number }
export interface OAssignment { id: string; projectId: string; personId: string | null; allocationPercent: number | null; sortOrder?: number }
export interface OWait { id: string; projectId: string; startDate: string; days: number }
export interface OPlan { people: OPerson[]; projects: OProject[]; tasks: OTask[]; assignments: OAssignment[]; waits: OWait[] }

const DAY = 86_400_000;
export const num = (date: string): number => Math.round(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY);
export const iso = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
// The US federal holidays on the days they are observed, and the day after Thanksgiving (OWN-D99), written out by hand from a calendar.
const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-11-27', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-11-26', '2027-12-24', '2027-12-31',
  '2028-01-17', '2028-02-21', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-10-09', '2028-11-10', '2028-11-23', '2028-11-24', '2028-12-25',
].map(num));
/** The oracle knows the holidays of 2026 to 2028 only: a plan it is given must stay inside those years. */
export const ORACLE_LAST_DAY = num('2028-12-31');
export const working = (n: number): boolean => { const weekday = new Date(n * DAY).getUTCDay(); return weekday !== 0 && weekday !== 6 && !HOLIDAYS.has(n); };

const capacityOn = (person: OPerson | undefined, n: number): number => {
  if (person === undefined) return 1;
  let best: { from: number; percent: number | null } | null = null;
  person.capacity.forEach((row) => {
    const from = row.from === null ? Number.NEGATIVE_INFINITY : num(row.from);
    if (from <= n && (best === null || from >= best.from)) best = { from, percent: row.percent };
  });
  const found = best as { from: number; percent: number | null } | null;
  return found === null || found.percent === null ? 1 : found.percent / 100;
};

export interface OCell { allocated: number; workDays: number; availableDays: number; over: boolean }
export interface ORow { personId: string; cells: OCell[] }
export interface OResult { rows: ORow[]; /** Work in days that the walk of each scheduled work project delivers from today on, by project. */ delivered: Map<string, number>; /** Projects whose work is not finished within the horizon. */ endless: string[] }

const counts = (person: OPerson | undefined): boolean => person !== undefined && person.active !== false && person.kind !== 'stakeholder';

export function oracleLoad(plan: OPlan, today: string, fromMonth: string, toMonth: string): OResult {
  const people = new Map(plan.people.map((person) => [person.id, person]));
  const inPlan = plan.projects.filter((project) => (project.deletedAt === null || project.deletedAt === undefined) && ['proposed', 'active', 'paused'].includes(project.lifecycle));
  const first = num(`${fromMonth}-01`);
  const months: { from: number; to: number }[] = [];
  for (let year = Number(fromMonth.slice(0, 4)), month = Number(fromMonth.slice(5, 7)); `${year}-${String(month).padStart(2, '0')}` <= toMonth; month === 12 ? (year += 1, month = 1) : (month += 1)) {
    const start = num(`${year}-${String(month).padStart(2, '0')}-01`);
    const next = month === 12 ? num(`${year + 1}-01-01`) : num(`${year}-${String(month + 1).padStart(2, '0')}-01`);
    months.push({ from: start, to: next - 1 });
  }
  const last = (months.at(-1) as { to: number }).to;
  const t = num(today);

  // rule 4: who has a row
  const rowIds: string[] = [];
  for (const project of inPlan) for (const a of plan.assignments.filter((one) => one.projectId === project.id)) {
    if (a.personId === null || a.allocationPercent === null || !counts(people.get(a.personId))) continue;
    if (!rowIds.includes(a.personId)) rowIds.push(a.personId);
  }
  // per person, per day: the share of the day that is claimed, and the work it gives
  const claim = new Map(rowIds.map((id) => [id, new Map<number, { time: number; work: number }>()]));
  const add = (personId: string, n: number, share: number): void => {
    if (n < first || n > last || !working(n)) return;
    const capacity = capacityOn(people.get(personId), n);
    if (capacity === 0) return; // rule 7
    const days = claim.get(personId) as Map<number, { time: number; work: number }>;
    const day = days.get(n) ?? { time: 0, work: 0 };
    day.time += share;
    day.work += share * capacity;
    days.set(n, day);
  };
  const delivered = new Map<string, number>();
  const endless: string[] = [];

  for (const project of inPlan) {
    if (project.lifecycle === 'paused') continue; // rule 3
    const mine = plan.assignments.filter((a) => a.projectId === project.id && a.allocationPercent !== null);
    const rowed = mine.filter((a) => a.personId !== null && rowIds.includes(a.personId) && counts(people.get(a.personId)));
    if (project.type === 'event') { // rule 5
      const start = project.startDate ?? project.finishDate ?? today;
      const finish = project.finishDate ?? start;
      for (let n = Math.max(num(start), first); n <= Math.min(num(finish), last); n += 1) for (const a of rowed) add(a.personId as string, n, (a.allocationPercent as number) / 100);
      continue;
    }
    // rule 6
    const sized = plan.tasks.filter((task) => task.projectId === project.id);
    let remaining: number | null;
    if (sized.some((task) => task.effortDays !== null)) remaining = sized.filter((task) => task.status !== 'done').reduce((sum, task) => sum + (task.effortDays ?? 0), 0);
    else if (project.sizeDays !== null) remaining = Math.min(project.remainingDays ?? project.sizeDays, project.sizeDays);
    else remaining = null;
    if (project.startDate === null || remaining === null) continue;
    const waiting = new Set<number>();
    for (const wait of plan.waits.filter((one) => one.projectId === project.id)) {
      let n = num(wait.startDate);
      for (let left = wait.days; left > 0; n += 1) if (working(n)) { waiting.add(n); left -= 1; }
    }
    const open = (n: number): boolean => working(n) && !waiting.has(n);
    // who delivers work: everyone with an allocation who counts, and an allocation that names nobody (it works at full capacity)
    const workers = mine.filter((a) => a.personId === null || !people.has(a.personId) || counts(people.get(a.personId)));
    const rate = (n: number): number => workers.reduce((sum, a) => sum + ((a.allocationPercent as number) / 100) * (a.personId === null ? 1 : capacityOn(people.get(a.personId), n)), 0);
    let day = Math.max(num(project.startDate), t);
    while (!open(day)) day += 1;
    if (remaining <= 1e-9) continue; // nothing is left to do
    const parts = new Map<number, number>();
    let left = remaining;
    let any = false;
    let finished = false;
    for (let walked = 1; walked <= 1305; walked += 1) {
      const r = rate(day);
      if (r > 0) any = true;
      if (r >= left - 1e-9) { parts.set(day, r > 0 ? Math.min(1, left / r) : 1); finished = true; break; }
      parts.set(day, 1);
      left -= r;
      day += 1;
      while (!open(day)) day += 1;
    }
    if (!any) continue; // nobody delivers anything: no schedule, no load
    if (finished) {
      let sum = 0;
      for (const [n, part] of parts) { sum += part * rate(n); for (const a of rowed) add(a.personId as string, n, part * ((a.allocationPercent as number) / 100)); }
      delivered.set(project.id, sum);
    } else {
      endless.push(project.id);
      for (let n = Math.max(num(project.startDate), t, first); n <= last; n += 1) if (open(n)) for (const a of rowed) add(a.personId as string, n, (a.allocationPercent as number) / 100);
    }
  }

  const rows = rowIds.map((personId): ORow => {
    const person = people.get(personId) as OPerson;
    const days = claim.get(personId) as Map<number, { time: number; work: number }>;
    return {
      personId,
      cells: months.map((month) => {
        let there = 0; let time = 0; let work = 0; let available = 0;
        for (let n = month.from; n <= month.to; n += 1) {
          if (!working(n)) continue;
          const capacity = capacityOn(person, n);
          if (capacity > 0) there += 1;
          available += capacity;
          time += days.get(n)?.time ?? 0;
          work += days.get(n)?.work ?? 0;
        }
        const allocated = there === 0 ? 0 : (time * 100) / there;
        return { allocated, workDays: work, availableDays: available, over: person.kind !== 'project-manager' && allocated > 110.05 };
      }),
    };
  });
  return { rows, delivered, endless };
}
