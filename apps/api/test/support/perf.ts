// QA-130 / P05-AC-28: server-time budgets of the plan read models on the scale fixture (QA-204). Server time is the `app` part of
// `Server-Timing`; the figure is the p95 of `runs` sequential requests after a warm-up.
import { ulidFor } from '@pp/schema';
import type { Ref } from './ref.ts';

/** `method` and `body` (R3-POLISH): a budget of a POST that writes nothing, such as `changes.preview`. */
export interface Budget { name: string; url: string; query?: Record<string, string>; ms: number; maxKb?: number; method?: 'GET' | 'POST'; body?: unknown }
export interface Measured extends Budget { runs: number; p50: number; p95: number; max: number; kb: number; ok: boolean }

/** QA-130 rows for the plan models. `plan.roadmap` takes its default window with every `include` (the spec's `include=tasks` has no such member: tasks are never rows, API 4.3 item 3). */
export const PLAN_BUDGETS: Budget[] = [
  { name: 'plan.summary', url: '/plan/summary', ms: 200 },
  { name: 'plan.roadmap', url: '/plan/roadmap', ms: 300, maxKb: 600 },
  { name: 'plan.load', url: '/plan/load', ms: 200 },
  { name: 'plan.quarters', url: '/plan/quarters', ms: 200 },
  { name: 'plan.dependencyTracker', url: '/plan/dependency-tracker', ms: 200 },
  { name: 'plan.events', url: '/plan/events', ms: 200 },
  { name: 'plan.scheduleNotes', url: '/plan/schedule-notes', ms: 200 },
  { name: 'plan.health', url: '/plan/health', ms: 200 },
  { name: 'plan.goals', url: '/plan/goals', ms: 200 },
  { name: 'plan.projects', url: '/plan/projects', ms: 200 },
  { name: 'plan.project', url: '/plan/projects/scale-project-001', ms: 200 },
  { name: 'plan.sizing', url: '/plan/sizing/scale-project-001', ms: 200 },
  { name: 'plan.finishBy', url: '/plan/projects/scale-project-001/finish-by', query: { date: '2026-12-31' }, ms: 200 }, // OWN-D145: three answers, each checked by a new End date
  { name: 'plan.person', url: `/plan/people/${ulidFor('per', 'scale-person-0', 0)}`, ms: 200 },
];

const appMs = (header: unknown): number => {
  const match = /app;dur=([\d.]+)/.exec(String(header ?? ''));
  if (!match) throw new Error('no Server-Timing app part: run with NODE_ENV test or development');
  return Number(match[1]);
};

export async function measure(r: Ref, budgets: readonly Budget[] = PLAN_BUDGETS, runs = 30): Promise<Measured[]> {
  const out: Measured[] = [];
  for (const budget of budgets) {
    const times: number[] = [];
    let bytes = 0;
    for (let i = 0; i < runs + 2; i += 1) {
      const response = await r.app.inject({ method: budget.method ?? 'GET', url: `/api/v1${budget.url}`, query: budget.query ?? {}, headers: { 'x-test-principal': 'owner', ...(budget.body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(budget.body === undefined ? {} : { payload: JSON.stringify(budget.body) }) });
      if (response.statusCode !== 200) throw new Error(`${budget.name}: HTTP ${response.statusCode}`);
      if (i >= 2) times.push(appMs(response.headers['server-timing'])); // the first two requests warm the caches
      bytes = Buffer.byteLength(response.body);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)] as number;
    const kb = Math.round(bytes / 102.4) / 10;
    out.push({ ...budget, runs, p50: times[Math.floor(times.length / 2)] as number, p95, max: times[times.length - 1] as number, kb, ok: p95 <= budget.ms && (budget.maxKb === undefined || kb <= budget.maxKb) });
  }
  return out;
}

export const table = (rows: readonly Measured[]): string =>
  rows.map((row) => `${row.name.padEnd(30)} p50 ${row.p50.toFixed(1).padStart(6)} ms  p95 ${row.p95.toFixed(1).padStart(6)} ms  max ${row.max.toFixed(1).padStart(6)} ms  ${String(row.kb).padStart(6)} KB  budget ${row.ms} ms${row.maxKb ? ` / ${row.maxKb} KB` : ''}  ${row.ok ? 'ok' : 'MISS'}`).join('\n');

/**
 * R3-POLISH (P14-AC-04, P09-AC-31, QA-130): the reads Release 3 added, on the 120-project scale fixture. `changes.preview` moves the start date of twenty
 * projects by a week, as the What if screen sends it; `changes.list` is the Undo history's read, with the names of what changed.
 */
export async function release3Budgets(r: Ref): Promise<Budget[]> {
  const listed = await r.app.inject({ method: 'GET', url: '/api/v1/projects', query: { limit: '50', sort: 'key' }, headers: { 'x-test-principal': 'owner' } });
  const projects = (JSON.parse(listed.body) as { data: { id: string; version: number; startDate: string | null; type: string }[] }).data.filter((project) => project.startDate !== null && project.type === 'work').slice(0, 20);
  if (projects.length < 20) throw new Error(`the scale fixture has ${projects.length} dated work projects among its first 50`);
  const later = (date: string): string => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); }; // a test date, not a plan calculation
  const operations = projects.map((project) => ({ op: 'update', entity: 'projects', id: project.id, expectedVersion: project.version, data: { startDate: later(project.startDate as string) } }));
  return [
    { name: 'changes.preview, 20 start-date moves', url: '/changes/preview', method: 'POST', body: { operations }, ms: 500 },
    { name: 'search.query, every record of a kind matches', url: '/search', query: { q: 'task', limit: '100' }, ms: 150 },
    { name: 'search.query, one record by its key', url: '/search', query: { q: 'scale-project-077' }, ms: 150 },
    { name: 'plan.finishBy', url: '/plan/projects/scale-project-001/finish-by', query: { date: '2026-12-31' }, ms: 200 },
    { name: 'changes.list with labels (50 rows)', url: '/changes', query: { limit: '50', expand: 'labels' }, ms: 100 },
    { name: 'projects.list (50 rows)', url: '/projects', query: { limit: '50' }, ms: 100 },
    // the 600 KB of QA-130 is the size at the 50 projects of QA-204 (P05-AC-28 holds it there); at 120 projects the answer is larger and only its time is a budget
    { name: 'plan.roadmap', url: '/plan/roadmap', ms: 300 },
    { name: 'plan.load', url: '/plan/load', ms: 200 },
    { name: 'plan.projects', url: '/plan/projects', ms: 200 },
  ];
}
