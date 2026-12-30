// `pnpm plan:report [--today <YYYY-MM-DD>] [--as owner|viewer]` (P05-AC-31): the "sync plan" report as plain text, read through the
// same plan service the API uses, so what it prints is what `plan.summary` and `plan.load` answer. It reads the database named by
// PP_MONGODB_URI / PP_MONGODB_DB (default: the local `pp_dev` seeded by `pnpm seed`) and never writes. Synthetic data only.
import { MongoClient } from 'mongodb';
import { createServices } from '../apps/api/src/services/create-services.ts';
import { todayIn } from '../apps/api/src/services/clock.ts';
import type { Principal } from '../apps/api/src/services/context.ts';
import type { PlanReadContext } from '../apps/api/src/services/plan/index.ts';

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};
const uri = process.env.PP_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const dbName = process.env.PP_MONGODB_DB ?? 'pp_dev';
const as = flag('--as') ?? 'owner';
const today = flag('--today');

const OWNER: Principal = {
  access: { userId: 'usr_owner', role: 'owner', tokenId: null, scopes: new Set(['read']), includeRestricted: true, restrictedProjectIds: 'all', channel: 'ui' },
  actor: { userId: 'usr_owner', tokenId: null, name: 'plan:report', tool: null },
};
const VIEWER: Principal = { access: { ...OWNER.access, role: 'viewer', includeRestricted: false, restrictedProjectIds: new Set() }, actor: OWNER.actor };

const pad = (text: string, width: number): string => (text.length >= width ? text.slice(0, width) : text + ' '.repeat(width - text.length));
const pct = (value: number): string => `${(Math.round(value * 10) / 10).toFixed(1)}%`;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayName = (iso: string | null): string => (iso === null ? '-' : `${WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${iso}`);

async function main(): Promise<void> {
  if (as !== 'owner' && as !== 'viewer') throw new Error('--as accepts owner or viewer');
  if (today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('--today must be YYYY-MM-DD');
  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 }).connect();
  try {
    const db = client.db(dbName);
    const services = createServices({ db, config: { nodeEnv: process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'production' ? process.env.NODE_ENV : 'development' } });
    const settings = await db.collection('settings').findOne({ _id: 'settings' as never });
    const day = today ?? todayIn(String(settings?.timezone ?? 'America/New_York'), new Date());
    const principal = as === 'viewer' ? VIEWER : OWNER;
    const context: PlanReadContext = { access: principal.access, actor: principal.actor, today: day, asOf: null, audience: as === 'viewer' ? 'presentation' : 'internal' };
    const summary = await services.plan.summary(context, {});
    const load = await services.plan.load(context, {});
    const s = summary.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a text report reads members by name
    const l = load.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

    const out: string[] = [];
    out.push(`PLAN REPORT   today ${dayName(day)}   audience ${context.audience}   window ${s.window.from} .. ${s.window.to}   engine ${String(summary.meta.engineVersion)}`);
    out.push('');
    out.push(`Projects in plan: ${s.counts.projectsInPlan}   scheduled ${s.counts.schedules.scheduled}  unscheduled ${s.counts.schedules.unscheduled}`);
    out.push('');
    // OWN-D24: no rank column; the rows are in start-date order (none last), then key, as plan.summary gives them
    out.push(`${pad('Project', 30)}${pad('State', 13)}${pad('Start', 16)}${pad('End date (calculated)', 24)}${pad('Size', 7)}Band`);
    for (const row of s.order) {
      const sc = row.schedule;
      out.push(`${pad(String(row.title), 30)}${pad(String(sc.state), 13)}${pad(dayName(sc.start), 16)}${pad(dayName(sc.finish), 24)}${pad(sc.sizeDays === null ? '-' : String(sc.sizeDays), 7)}${sc.sizeBand ?? '-'}`);
    }
    out.push('');
    const months = (l.months as { label: string }[]).map((m) => m.label);
    out.push(`Load (percent of each person's available working days; "!" = over 110%)`);
    out.push(pad('Person', 16) + months.map((label) => pad(label, 9)).join(''));
    for (const row of l.rows as { name: string; allocated: number[]; over: boolean[] }[]) {
      out.push(pad(row.name, 16) + row.allocated.map((value, i) => pad(`${pct(value)}${row.over[i] ? '!' : ''}`, 9)).join(''));
    }
    out.push('');
    out.push(`Over-allocated: ${s.overAllocated.people} people in ${s.overAllocated.months} person-months`);
    for (const person of s.load.overAllocatedPeople) out.push(`  ${person.name}: peak ${pct(person.peak)} in ${person.months.map((m: { ym: string; allocated: number }) => `${m.ym} ${pct(m.allocated)}`).join(', ')}`);
    out.push(`Schedule notes: ${s.scheduleNotes.count} ${JSON.stringify(s.scheduleNotes.byCode)}`);
    out.push(`Dependency tracker: open ${s.dependencies.open}, overdue ${s.dependencies.overdue}, soon ${s.dependencies.soon} (to ${s.dependencies.soonUntil}), no date ${s.dependencies.nodate}`);
    out.push(`Health: ${s.health.ok ? 'ok' : 'findings'}   ${s.health.checks.map((c: { id: string; status: string; findingCount: number }) => `${c.id}:${c.findingCount}`).join('  ')}`);
    console.log(out.join('\n'));
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  console.error(`plan:report FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
