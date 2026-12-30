// API-170 item 1: the service layer is built from a database handle, a clock and a config, and is callable without
// HTTP. Handlers receive it through `OpContext.services`; the CLI, the importer and the tests build their own.
import type { Db } from 'mongodb';
import type { IdFactory } from '@pp/schema';
import type { Clock } from './clock.ts';
import type { ChangeService } from './changes/change-set.ts';
import type { PublicChangesService } from './changes/public.ts';
import type { ChangesReadService } from './changes/read.ts';
import type { BackupStatusService } from './backup-status.ts';
import type { AuditReadService } from './changes/audit-read.ts';
import type { UndoService } from './changes/undo.ts';
import type { ProjectsService } from './projects/projects.ts';
import type { AttachmentsService } from './projects/attachments.ts';
import type { MilestonesService } from './children/milestones.ts';
import type { TasksService } from './children/tasks.ts';
import type { AssignmentsService } from './children/assignments.ts';
import type { WaitsService } from './children/waits.ts';
import type { DependenciesService } from './children/dependencies.ts';
import type { ExternalRefsService } from './children/external-refs.ts';
import type { AuditRepository } from './changes/audit-repository.ts';
import type { AccessControl } from './auth/access-control.ts';
import type { AuthService } from './auth/auth-service.ts';
import type { PreferencesService } from './preferences.ts';
import type { UserRepository } from '../repositories/users.ts';
import type { SettingsService } from './reference/settings.ts';
import type { PeopleService } from './reference/people.ts';
import type { GoalsService, GroupsService, EventsService } from './reference/simple.ts';
import type { TrashService } from './trash/trash.ts';
import type { LookupService } from './reference/lookup.ts';
import type { PlanCalculator, PlanService } from './plan/index.ts';
import type { SearchService } from './search/search.ts';
import type { EventCounters } from './event-counters.ts';
import type { SystemStatusService } from './system-status.ts';

export interface ServiceConfig {
  nodeEnv: 'development' | 'test' | 'production';
  appVersion: string;
  build: string;
  /** Directory of the migration scripts `ready()` compares against; the shipped one when absent (tests point it elsewhere). */
  migrationsDir?: string;
  /** The backup job's status folder (OWN-D133); absent or null: no backups on this server. */
  statusDir?: string | null;
  /** For `system.status` (OPS-410, OWN-D158): the log level, the MCP switches, whether a token is set and the limit per address. No value of a secret. */
  logLevel?: string;
  mcpEnabled?: boolean;
  mcpReadonly?: boolean;
  apiToken?: boolean;
  globalPerMin?: number;
}

export interface Services {
  db: Db;
  clock: Clock;
  config: ServiceConfig;
  ids: IdFactory;
  /** The change-set core (DM-805): the one way a plan entity is written. */
  changes: ChangeService;
  /** Owner 2026-12-30: the permanent delete of a record in the trash. */
  trash: TrashService;
  /** The public `changes.preview|apply` (P3): the core behind the API-131 refusals and `previewHash`. */
  changeRequests: PublicChangesService;
  /** `changes.list|get|feed` (R1-UNDO, API-144). */
  changeLog: ChangesReadService;
  /** `audit.query|get` (P10a, API-073): REST diagnosis only. */
  auditLog: AuditReadService;
  /** `changes.undo|redo` (R1-UNDO, API-143). */
  undo: UndoService;
  /** `system.backupStatus` (OWN-D133): what the backup job wrote about its last run. */
  backupStatus: BackupStatusService;
  /** `system.status` (OPS-410, OWN-D158): the state of this server for Settings, System. */
  systemStatus: SystemStatusService;
  /** The 24-hour counts of security events and errors (OPS-410); counted where the log line is written. */
  eventCounts: EventCounters;
  audit: AuditRepository;
  /** Passwords, token, throttle, sessions and CSRF (REL-111..116); the authentication layer, before any identity exists. */
  access: AccessControl;
  auth: AuthService;
  preferences: PreferencesService;
  users: UserRepository;
  /** Reference data (P2): settings, people and availability, goals, groups, calendar windows and the lookup. */
  settings: SettingsService;
  people: PeopleService;
  goals: GoalsService;
  groups: GroupsService;
  events: EventsService;
  lookup: LookupService;
  /** Projects and their attachments (P3). */
  projects: ProjectsService;
  attachments: AttachmentsService;
  /** Milestones, deadlines and tasks (P4a). */
  milestones: MilestonesService;
  tasks: TasksService;
  /** Assignments, dependencies and external references (P4b). */
  assignments: AssignmentsService;
  /** Waits (OWN-D25). */
  waits: WaitsService;
  dependencies: DependenciesService;
  externalRefs: ExternalRefsService;
  /** The plan read models (P5c, API section 4). */
  plan: PlanService;
  /** `search.query` (R3-NAV, OWN-D147): one read over the plan's records. */
  search: SearchService;
  /** The calculation the services share (impact, schedules); not an operation entry point. */
  planCalc: PlanCalculator;
  /** system.ready (OPS-209): the database answers, the schema version equals the code's, no migration is pending. */
  ready(): Promise<boolean>;
  /** The name of this installation shown in `system.version` and the MCP instructions: `settings.installationName`, or null (also when the read fails). */
  installationName(): Promise<string | null>;
  /** DM-014: the calendar day in `settings.timezone` now (the default zone until the settings document exists). */
  today(): Promise<string>;
}
