// lookup.reference (API section 3.9, MCP-113): the small lists an agent needs to choose valid values. Never users or
// tokens. `settings` carries the settings version and every key of the settings schema except `schemaVersion`; kind
// `settings` therefore also returns both band lists, so a `settings.update` can be written from this one response.
import { ENUM_CATALOGUE } from '@pp/schema';
import { authorize } from '../authorize.ts';
import type { RefContext, RefDeps } from './context.ts';
import { viewOf } from './views.ts';

export const LOOKUP_KINDS = ['goals', 'groups', 'events', 'bands', 'settings', 'enums'] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

export interface LookupInput {
  kinds?: readonly LookupKind[] | undefined;
  eventsFrom?: string | undefined;
  eventsTo?: string | undefined;
}

export interface LookupService {
  reference(ctx: RefContext, input: LookupInput): Promise<Record<string, unknown>>;
}

const SETTINGS_KEYS = ['installationName', 'timezone', 'fiscalYearStartMonth', 'windowMonths', 'hoursPerDay', 'unitDisplay', 'dependencySoonDays', 'staleDaysDefault', 'horizonNotes', 'peopleOrder', 'jiraBaseUrl'] as const;

/** The same day one year on (29 February becomes 28 February): the default end of the events window. */
export function plusOneYear(day: string): string {
  const [year = '0', month = '01', date = '01'] = day.split('-');
  const next = Number(year) + 1;
  const leap = next % 4 === 0 && (next % 100 !== 0 || next % 400 === 0);
  return `${String(next).padStart(4, '0')}-${month}-${month === '02' && date === '29' && !leap ? '28' : date}`;
}

export function createLookupService(deps: RefDeps): LookupService {
  const { repo } = deps;
  return {
    async reference(ctx, input) {
      authorize(ctx.actor, 'lookup.reference');
      const kinds = new Set<LookupKind>(input.kinds && input.kinds.length > 0 ? input.kinds : LOOKUP_KINDS);
      const session = ctx.session ? { session: ctx.session } : {};
      const out: Record<string, unknown> = {};
      if (kinds.has('goals')) out.goals = (await repo.find(ctx.access, 'goals', {}, { ...session, sort: { sortOrder: 1, name: 1 }, collation: { locale: 'en', strength: 2 } })).map((doc) => viewOf(doc));
      if (kinds.has('groups')) out.groups = (await repo.find(ctx.access, 'groups', {}, { ...session, sort: { name: 1 }, collation: { locale: 'en', strength: 2 } })).map((doc) => viewOf(doc));
      if (kinds.has('events')) {
        const from = input.eventsFrom ?? ctx.today;
        const to = input.eventsTo ?? plusOneYear(from);
        // Events that overlap the window: they start on or before its end and finish on or after its start.
        out.events = (await repo.find(ctx.access, 'events', { start: { $lte: to }, finish: { $gte: from } }, { ...session, sort: { start: 1, _id: 1 } })).map((doc) => viewOf(doc));
      }
      if (kinds.has('bands') || kinds.has('settings')) {
        const settings = await repo.byId(ctx.access, 'settings', 'settings', session);
        if (settings) {
          out.sizeBands = settings.sizeBands;
          out.loadBands = settings.loadBands;
          if (kinds.has('settings')) out.settings = { version: settings.version, ...Object.fromEntries(SETTINGS_KEYS.map((key) => [key, settings[key]])) };
        }
      }
      if (kinds.has('enums')) {
        out.enums = Object.fromEntries(Object.entries(ENUM_CATALOGUE).map(([key, entry]) => [key, [...(entry.schema as unknown as { options: readonly string[] }).options]]));
      }
      return out;
    },
  };
}
