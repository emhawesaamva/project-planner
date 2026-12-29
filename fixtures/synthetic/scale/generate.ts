// QA-204: the scale fixture. Deterministic synthetic documents (no member data, GR-03): by default 50 projects, 500 tasks, 200
// milestones, 120 assignments, 80 dependencies and 7 people (`--projects <n>` scales the children in proportion). The documents are
// written straight into the plan collections of a throw-away database (the OPS-104 guard runs first); they are the stored shapes the
// read models consume, so this is a performance fixture, not a test of the write path. `pnpm seed:scale [--projects <n>] [--reset]`.
import { MongoClient } from 'mongodb';
import type { Db } from 'mongodb';
import { ulidFor } from '@pp/schema';
import { assertDestructiveAllowed, DestructiveCommandRefused } from '../../../apps/api/src/db/guard.ts';
import { runMigrations } from '../../../apps/api/src/db/migrations.ts';

export interface ScaleOptions { projects?: number }
export interface ScaleDocs {
  people: Record<string, unknown>[]; goals: Record<string, unknown>[]; groups: Record<string, unknown>[]; projects: Record<string, unknown>[];
  milestones: Record<string, unknown>[]; tasks: Record<string, unknown>[]; assignments: Record<string, unknown>[]; dependencies: Record<string, unknown>[];
}

const NOW = new Date('2026-12-04T09:00:00.000Z');
const stamp = { version: 1, createdAt: NOW, createdBy: 'usr_system', updatedAt: NOW, updatedBy: 'usr_system' };
const pad = (n: number, width = 3): string => String(n).padStart(width, '0');
const addDays = (iso: string, days: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** A Monday on or after 2026-12-07, `week` weeks in. */
const mondayAfter = (week: number): string => addDays('2026-12-07', 7 * week);

const PERSON_ROWS = [
  { name: 'Scale Person 1', kind: 'team' }, { name: 'Scale Person 2', kind: 'team' }, { name: 'Scale Person 3', kind: 'team' }, { name: 'Scale Person 4', kind: 'team' },
  { name: 'Scale Placeholder', kind: 'placeholder' }, { name: 'Scale Stakeholder', kind: 'stakeholder' }, { name: 'Scale Consultant', kind: 'consultant' },
] as const;

/** The scale documents. Pure and deterministic: the same options give the same documents on every machine. */
export function scaleDocs(options: ScaleOptions = {}): ScaleDocs {
  const n = options.projects ?? 50;
  if (!Number.isInteger(n) || n < 1 || n > 5000) throw new Error('--projects must be an integer from 1 to 5000');
  const counts = { tasks: 10 * n, milestones: 4 * n, assignments: Math.round(2.4 * n), dependencies: Math.round(1.6 * n) };
  const personId = (i: number): string => ulidFor('per', `scale-person-${i}`, 0);
  const goalId = (i: number): string => ulidFor('gol', `scale-goal-${i}`, 0);
  const groupId = (i: number): string => ulidFor('grp', `scale-group-${i}`, 0);
  const projectId = (i: number): string => ulidFor('prj', `scale-${pad(i)}`, 0);

  const people = PERSON_ROWS.map((row, i) => ({
    _id: personId(i), name: row.name, kind: row.kind, fullName: null, active: true, title: null, team: null, company: null, email: null, aliases: [], color: null, wikiPage: null,
    capacity: row.kind === 'team' ? [{ from: null, percent: 80, note: null }] : [], deletedAt: null, ...stamp,
  }));
  const goals = ['Scale goal A', 'Scale goal B', 'Scale goal C', 'Scale goal D'].map((name, i) => ({ _id: goalId(i), name, color: ['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100'][i], outcome: '', sortOrder: i, archived: false, ...stamp }));
  const groups = ['Scale group 1', 'Scale group 2'].map((name, i) => ({ _id: groupId(i), name, description: null, archived: false, ...stamp }));

  const milestonesByProject = new Map<number, string[]>();
  const projects = Array.from({ length: n }, (_, i) => {
    const key = `scale-project-${pad(i + 1)}`;
    return {
      _id: projectId(i), key, title: `Scale Project ${pad(i + 1)}`, previousKeys: [], planTitle: null, summary: 'A synthetic project for the scale fixture.', tags: [],
      lifecycle: i % 10 === 9 ? 'proposed' : 'active', health: i % 7 === 3 ? 'at-risk' : 'on-track', healthNote: null, rank: i + 1, goalIds: [goalId(i % 4)],
      // the first two thirds of the projects sit in a group so the roadmap has heading rows; groups are contiguous by rank
      groupId: i < n * 0.3 ? groupId(0) : i < n * 0.6 ? groupId(1) : null,
      type: 'work', startDate: mondayAfter(i % 20), finishDate: null, sizeDays: null, remainingDays: null, remainingAsOf: null,
      brief: 'A synthetic project for the scale fixture.',
      epic: null, externalRefKeys: [], visibility: 'normal', restrictedTo: [], nextMilestoneNumber: 1, closure: null, deletedPreviousRank: null, legacy: null, archived: false, deletedAt: null, ...stamp,
    };
  });

  const milestones: Record<string, unknown>[] = [];
  for (let m = 0; m < counts.milestones; m += 1) {
    const i = m % n;
    const number = Math.floor(m / n) + 1;
    const id = ulidFor('mil', `scale-${pad(i)}-m${number}`, 0);
    milestonesByProject.set(i, [...(milestonesByProject.get(i) ?? []), id]);
    milestones.push({
      _id: id, projectId: projectId(i), kind: 'milestone', number, name: `Milestone ${number}`, doneWhen: null, date: addDays(mondayAfter(i % 20), 21 * number + (m % 5)), dateNote: null,
      deadlineType: number === 4 && i % 4 === 0 ? 'soft' : null, status: 'upcoming', externalRefs: [], externalRefKeys: [], ...stamp,
    });
  }
  for (const [i, project] of projects.entries()) (project as { nextMilestoneNumber: number }).nextMilestoneNumber = (milestonesByProject.get(i)?.length ?? 0) + 1;

  const tasks = Array.from({ length: counts.tasks }, (_, t) => {
    const i = t % n;
    const sort = Math.floor(t / n) + 1;
    const ids = milestonesByProject.get(i) ?? [];
    const done = sort === 1 && i % 5 === 0;
    return {
      _id: ulidFor('tsk', `scale-${pad(i)}-t${sort}`, 0), projectId: projectId(i), name: `Task ${sort}`, description: null, effortDays: 1 + ((t * 7) % 5), milestoneId: ids.length === 0 ? null : (ids[sort % ids.length] as string),
      status: done ? 'done' : 'not-started', actualFinish: done ? '2026-12-01' : null, sortOrder: sort, externalRefs: [], externalRefKeys: [], ...stamp,
    };
  });

  const assignments = Array.from({ length: counts.assignments }, (_, a) => {
    const i = a % n;
    const round = Math.floor(a / n);
    return {
      _id: ulidFor('asg', `scale-${pad(i)}-a${round}`, 0), projectId: projectId(i), personId: personId((i + round * 2) % 4), allocationPercent: 20 + ((a * 10) % 30), role: round === 0 ? 'Lead' : null,
      sortOrder: round + 1, ...stamp,
    };
  });

  const dependencies = Array.from({ length: counts.dependencies }, (_, d) => {
    const i = d % n;
    const sort = Math.floor(d / n) + 1;
    return {
      _id: ulidFor('dep', `scale-${pad(i)}-d${sort}`, 0), projectId: projectId(i), type: 'vendor', title: `Dependency ${sort}`, milestoneId: null, target: null, eventId: null, ownerId: personId(d % 4), ownerText: null,
      needBy: addDays(mondayAfter(i % 20), 14 + (d % 30)), window: null, whenNote: null, status: 'open', resolvedOn: null, sortOrder: sort, ...stamp,
    };
  });
  return { people, goals, groups, projects, milestones, tasks, assignments, dependencies };
}

/** Replaces the plan collections of `db` with the scale documents. The caller has already passed the destructive guard. */
export async function loadScale(db: Db, options: ScaleOptions = {}): Promise<Record<string, number>> {
  const docs = scaleDocs(options);
  const counts: Record<string, number> = {};
  for (const [name, rows] of Object.entries(docs)) {
    await db.collection(name).deleteMany({});
    if (rows.length > 0) await db.collection(name).insertMany(rows as never[], { ordered: true });
    counts[name] = rows.length;
  }
  return counts;
}

function parseProjects(argv: string[]): number | undefined {
  const at = argv.indexOf('--projects');
  if (at === -1) return undefined;
  const value = Number(argv[at + 1]);
  if (!Number.isInteger(value)) throw new Error('--projects needs an integer');
  return value;
}

if (import.meta.url === new URL(process.argv[1] ?? '', 'file://').href || process.argv[1]?.endsWith('scale/generate.ts')) {
  const uri = process.env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
  const dbName = process.env.PP_MONGODB_DB ?? 'pp_dev';
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  let client: MongoClient | undefined;
  try {
    assertDestructiveAllowed({ command: 'seed:scale', nodeEnv, uri, dbName });
    const projects = parseProjects(process.argv.slice(2));
    client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 }).connect();
    const db = client.db(dbName);
    if (process.argv.includes('--reset')) await db.dropDatabase();
    await runMigrations(db, { log: () => undefined });
    const started = performance.now();
    const counts = await loadScale(db, projects === undefined ? {} : { projects });
    console.log(`seed:scale: loaded ${JSON.stringify(counts)} into ${dbName} in ${Math.round(performance.now() - started)} ms`);
  } catch (error) {
    console.error(error instanceof DestructiveCommandRefused ? error.message : `seed:scale FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await client?.close();
  }
}
