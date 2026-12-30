// API-170 item 1, OPS-270: `createServices({ db, clock, config })` takes an explicit database handle, so the importer's
// dry run and the tests build the real service layer against a throw-away database. It reads no global database name.
import type { Db } from 'mongodb';
import { SETTINGS_DEFAULTS, createIdFactory } from '@pp/schema';
import type { IdFactory } from '@pp/schema';
import { readiness } from '../db/readiness.ts';
import { limitDb } from '../db/time-limit.ts';
import { systemClock, todayIn } from './clock.ts';
import { createAuditRepository } from './changes/audit-repository.ts';
import { createChangeService } from './changes/change-set.ts';
import { PRODUCTION_ENTITIES } from '../entities/index.ts';
import type { EntityRegistry } from './changes/entity-def.ts';
import type { Clock } from './clock.ts';
import type { ServiceConfig, Services } from './services.ts';
import { createAccessControl, NO_ACCESS } from './auth/access-control.ts';
import type { AuthConfig } from './auth/access-control.ts';
import { createAuthService } from './auth/auth-service.ts';
import { createPreferencesService } from './preferences.ts';
import { createUserRepository } from '../repositories/users.ts';
import { createReferenceRepository } from '../repositories/reference.ts';
import { createSettingsService } from './reference/settings.ts';
import { createPeopleService } from './reference/people.ts';
import { createEventsService, createGoalsService, createGroupsService } from './reference/simple.ts';
import { createTrashService } from './trash/trash.ts';
import { createLookupService } from './reference/lookup.ts';
import { createPublicChangesService } from './changes/public.ts';
import { createChangesReadService } from './changes/read.ts';
import { createBackupStatusService } from './backup-status.ts';
import { createAuditReadService } from './changes/audit-read.ts';
import { createUndoService } from './changes/undo.ts';
import { createProjectsService } from './projects/projects.ts';
import { createAttachmentsService } from './projects/attachments.ts';
import { createMilestonesService } from './children/milestones.ts';
import { createTasksService } from './children/tasks.ts';
import { createAssignmentsService } from './children/assignments.ts';
import { createWaitsService } from './children/waits.ts';
import { createDependenciesService } from './children/dependencies.ts';
import { createExternalRefsService } from './children/external-refs.ts';
import { createPlanService } from './plan/index.ts';
import { createSearchService } from './search/search.ts';
import type { LoadHooks } from './plan/data.ts';
import { createEventCounters } from './event-counters.ts';
import { createSystemStatusService } from './system-status.ts';

export interface CreateServicesOptions {
  db: Db;
  clock?: Clock;
  config?: Partial<ServiceConfig>;
  /** The operation entities the change-set core knows; empty in production until P2, a test entity in tests. */
  entities?: EntityRegistry;
  /** In-process callers only (the fixture loader's deterministic ids, QA-203); the server never passes it. */
  ids?: IdFactory;
  /** Secrets and cookie settings of simple access mode; absent for in-process callers (nobody can sign in or use a token). */
  auth?: AuthConfig;
  /** Tests only (P05-AC-27): runs between two collection reads of a read model's snapshot. */
  planHooks?: LoadHooks;
}

const TIMEZONE_TTL_MS = 60_000;

export function createServices(options: CreateServicesOptions): Services {
  const db = limitDb(options.db); // owner 2026-12-30: no database work after the time of the request that asks for it
  const clock = options.clock ?? systemClock;
  const config: ServiceConfig = { nodeEnv: 'development', appVersion: '0.0.0', build: 'dev', ...options.config };
  const ids = options.ids ?? createIdFactory(() => clock.now().getTime());

  const audit = createAuditRepository(db);
  const users = createUserRepository(db);
  const access = createAccessControl(db, clock, options.auth ?? NO_ACCESS);

  let timezone: { value: string; at: number } | null = null;
  async function currentTimezone(): Promise<string> {
    const now = clock.now().getTime();
    if (timezone && now - timezone.at < TIMEZONE_TTL_MS) return timezone.value;
    try {
      const settings = await db.collection<{ _id: string; timezone?: string }>('settings').findOne({ _id: 'settings' }, { projection: { timezone: 1 } });
      timezone = { value: settings?.timezone ?? SETTINGS_DEFAULTS.timezone, at: now };
    } catch {
      return SETTINGS_DEFAULTS.timezone; // the database is not reachable: the default zone, not a failure of the request
    }
    return timezone.value;
  }

  const plan = createPlanService({ db, clock, hooks: options.planHooks, appVersion: config.appVersion });
  const changes = createChangeService({ db, clock, ids, entities: options.entities ?? PRODUCTION_ENTITIES, impact: ({ session, ctx, today, docs, loadAfter }) => plan.previewImpact({ session, access: ctx.access, today, docs, loadAfter }) });
  const undo = createUndoService({ db, changes, entities: options.entities ?? PRODUCTION_ENTITIES });
  const refDeps = { changes, repo: createReferenceRepository(db), clock };
  const backupStatus = createBackupStatusService({ statusDir: config.statusDir ?? null, clock });
  const eventCounts = createEventCounters(clock);

  return {
    db,
    clock,
    config,
    ids,
    changes,
    trash: createTrashService({ db, changes, entities: options.entities ?? PRODUCTION_ENTITIES }),
    changeRequests: createPublicChangesService({ changes }),
    changeLog: createChangesReadService({ db, entities: options.entities ?? PRODUCTION_ENTITIES }),
    auditLog: createAuditReadService({ audit, entities: options.entities ?? PRODUCTION_ENTITIES }),
    backupStatus,
    systemStatus: createSystemStatusService({ db, clock, access, backupStatus, events: eventCounts, config }),
    eventCounts,
    undo,
    audit,
    access,
    auth: createAuthService({ access, audit, users, ids, clock }),
    preferences: createPreferencesService({ users, clock }),
    users,
    settings: createSettingsService({ ...refDeps, onChanged: () => { timezone = null; } }), // the cached zone behind "today" must not outlive a change of settings.timezone
    people: createPeopleService({ ...refDeps, db, plan }),
    goals: createGoalsService(refDeps),
    groups: createGroupsService(refDeps),
    events: createEventsService(refDeps),
    lookup: createLookupService(refDeps),
    projects: createProjectsService({ db, changes, plan }),
    attachments: createAttachmentsService({ db, changes }),
    milestones: createMilestonesService({ db, changes }),
    tasks: createTasksService({ db, changes }),
    assignments: createAssignmentsService({ db, changes }),
    waits: createWaitsService({ db, changes }),
    dependencies: createDependenciesService({ db, changes }),
    externalRefs: createExternalRefsService({ db, changes }),
    plan,
    search: createSearchService({ db }),
    planCalc: plan,
    ready: () => readiness(db, config.migrationsDir),
    async installationName() {
      try {
        const settings = await db.collection<{ _id: string; installationName?: string | null }>('settings').findOne({ _id: 'settings' }, { projection: { installationName: 1 } });
        return settings?.installationName ?? SETTINGS_DEFAULTS.installationName;
      } catch {
        return SETTINGS_DEFAULTS.installationName;
      }
    },
    async today() {
      return todayIn(await currentTimezone(), clock.now());
    },
  };
}
