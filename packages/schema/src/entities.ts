// Stored shapes of the collections P1a creates: settings, users, sessions, auditLog, changeSets, changeFeed, counters,
// idempotencyKeys, migrations (DM-010, DM-102, DM-112, §3.1, §3.3, §18, §19). Each is a strict Zod object; the
// `$jsonSchema` validators are generated from them (DM-003). Collections of later slices add theirs with the slice.
//
// Timestamps use the `Timestamp` codec: a BSON Date stored, an ISO string on the wire (DM-013). A document built in
// code holds Dates; the validators in MongoDB are the backstop for it, and the wire examples parse through Zod.
import { z } from 'zod';
import { idPattern } from './ids.ts';
import type { IdPrefix } from './ids.ts';
import { AuditAction, AuditEntityType, Channel, IdempotencyState, MigrationStatus, SessionAmr, SessionPurpose, Size, UnitDisplay, UserRole, UserStatus } from './enums.ts';
import { Line, Name, Reason, Timestamp, Title, bareLine, n, text } from './primitives.ts';
import { RequestId } from './api.ts';

const idSchema = (prefix: IdPrefix) => z.string().regex(idPattern(prefix), `not a ${prefix} id`);

export const UsrId = idSchema('usr');
export const TokId = idSchema('tok');
export const PrjId = idSchema('prj');
export const PerId = idSchema('per');
export const PrpId = idSchema('prp');
export const AudId = idSchema('aud');
export const ChsId = idSchema('chs');

/**
 * DM-011 `ActorId`: `usr_<ULID>` or the reserved `usr_system` (DM-112). Simple access mode adds the reserved
 * `usr_owner` (REL-115), which is likewise not a ULID.
 */
export const ActorId = z.union([UsrId, z.literal('usr_system'), z.literal('usr_owner')]);

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'not a lower-case hex SHA-256');

/** DM-010 reads the six common fields of §1.3 off every collection except the ones that list their own timestamps. */
const commonShape = {
  version: z.int().min(1),
  createdAt: Timestamp,
  createdBy: ActorId,
  updatedAt: Timestamp,
  updatedBy: ActorId,
} as const;
/** DM-002a `commonFields`: the omit mask of the common fields except `_id`. */
export const commonFields = { version: true, createdAt: true, createdBy: true, updatedAt: true, updatedBy: true } as const;

/** Secret paths of the stored documents (DM-114, DM-851): replaced by `"[secret]"` in every diff, feed and operation. */
export const SECRET_PATHS: Readonly<Record<string, readonly string[]>> = {
  users: ['/passwordHash', '/totp/secretEnc', '/recoveryCodes'],
  apiTokens: ['/tokenHash'],
};
export const SECRET_PLACEHOLDER = '[secret]';

// ---- users (§3.1) ---------------------------------------------------------------------------------------------

/** Lower-case, trimmed e-mail (DM-110 family). `usr_owner` has none in simple access mode (REL-115): see `UserShape`. */
export const Email = z
  .string()
  .check(z.overwrite((value: string) => value.trim().toLowerCase()))
  .pipe(z.string().max(254).regex(/^[^\s@]+@[^\s@]+$/, 'not an e-mail address'))
  .meta({ bsonType: 'string', maxLength: 254 });

export const UserShape = z.strictObject({
  _id: ActorId,
  ...commonShape,
  // Deviation recorded as P1a-SI-2: REL-115 gives usr_owner "no email" while DM §3.1 requires one; nullable keeps both.
  email: Email.nullable(),
  name: Name,
  role: UserRole,
  personId: PerId.nullable(),
  passwordHash: z.string().startsWith('$argon2id$').nullable().meta({ secret: true }),
  mustChangePassword: z.boolean(),
  totp: z
    .strictObject({ secretEnc: z.string().max(400), lastStep: z.int().min(0), enabledAt: Timestamp.nullable() })
    .nullable()
    .meta({ secret: true }),
  recoveryCodes: z
    .array(z.strictObject({ hash: z.string().startsWith('$argon2id$'), usedAt: Timestamp.nullable() }))
    .max(10)
    .meta({ secret: true }),
  status: UserStatus,
  lastLoginAt: Timestamp.nullable(),
  anonymisedAt: Timestamp.nullable(),
  preferences: z.object({}).catchall(z.unknown()),
});
export const UserSchema = UserShape;

// ---- settings (§2, DM-100) ------------------------------------------------------------------------------------

const ascending = (values: number[]): boolean => values.every((value, index) => index === 0 || value > (values[index - 1] ?? 0));
const uniqueBy = <T>(key: (value: T) => string) => (values: T[]): boolean => new Set(values.map(key)).size === values.length;

const YearMonth = z.string().regex(/^(20\d\d|2099)-(0[1-9]|1[0-2])$/, 'not a YYYY-MM month');
const IanaZone = z.string().refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone) || zone === 'UTC', { error: 'not an IANA time zone', params: { code: 'settings.invalid' } });

/** Ruling Q19: a range violation of a Part 4 coded field reports the code, so the range is a refinement; `.meta` keeps the bound for `$jsonSchema`. */
export function ranged<T extends z.ZodType<number>>(base: T, code: string, bounds: { min?: number; max?: number; exclusiveMin?: number }): z.ZodType<number> {
  const { min, max, exclusiveMin } = bounds;
  const meta: Record<string, unknown> = { bsonType: 'number' };
  if (exclusiveMin !== undefined) Object.assign(meta, { minimum: exclusiveMin, exclusiveMinimum: true });
  else if (min !== undefined) meta.minimum = min;
  if (max !== undefined) meta.maximum = max;
  return base
    .refine((value) => (exclusiveMin === undefined || value > exclusiveMin) && (min === undefined || value >= min) && (max === undefined || value <= max), {
      error: `out of range${min !== undefined ? ` from ${min}` : ''}${exclusiveMin !== undefined ? ` above ${exclusiveMin}` : ''}${max !== undefined ? ` to ${max}` : ''}`,
      params: { code },
    })
    .meta(meta);
}
const settingsInt = (min: number, max: number) => ranged(z.int(), 'settings.invalid', { min, max });
const settingsRefine = { params: { code: 'settings.invalid' } } as const;

export const SizeBand = z.strictObject({ size: Size, maxDays: ranged(n(3), 'settings.invalid', { exclusiveMin: 0, max: 10_000 }).nullable() });
export const HorizonNote = z.strictObject({ month: YearMonth, note: Line });

/**
 * OWN-D15: the name of this INSTALLATION of the application (for example the team that runs it), shown beside "Project Planner" when set. A nullable single line
 * with the length rule `appTitle` had (OWN-D15 replaced `appTitle`; migration 0013 renames the stored member). It is data: nothing in code spells it.
 */
export const InstallationName = Title.nullable();

const LoadThreshold = ranged(n(2), 'settings.invalid', { exclusiveMin: 0, max: 10 });

/** The editable settings fields (everything but `_id`, the common fields and the server-managed `schemaVersion`). */
export const settingsFields = {
  installationName: InstallationName,
  timezone: IanaZone,
  fiscalYearStartMonth: settingsInt(1, 12),
  windowMonths: settingsInt(1, 36),
  hoursPerDay: ranged(n(2), 'settings.invalid', { min: 1, max: 24 }),
  dependencySoonDays: settingsInt(1, 365),
  horizonNotes: z.array(HorizonNote).max(60).refine(uniqueBy<{ month: string }>((note) => note.month), { error: 'month must be unique', ...settingsRefine }),
  sizeBands: z
    .array(SizeBand)
    .length(5)
    .refine((bands) => bands.map((band) => band.size).join(',') === 'XS,S,M,L,XL', { error: 'sizes must be XS, S, M, L, XL in order', ...settingsRefine })
    .refine((bands) => bands.slice(0, 4).every((band) => band.maxDays !== null) && bands[4]?.maxDays === null, { error: 'only XL is open-topped', ...settingsRefine })
    .refine((bands) => ascending(bands.slice(0, 4).map((band) => band.maxDays ?? 0)), { error: 'maxDays must ascend', ...settingsRefine }),
  /** OWN-D72: five thresholds, six bands of the load table (BR-LOAD-9); four before migration 0023. */
  loadBands: z.array(LoadThreshold).length(5).refine(ascending, { error: 'loadBands must be strictly ascending', ...settingsRefine }),
  peopleOrder: z.array(PerId).refine(uniqueBy<string>((id) => id), { error: 'must be unique', ...settingsRefine }),
  unitDisplay: UnitDisplay,
  staleDaysDefault: settingsInt(1, 3650),
  jiraBaseUrl: bareLine().max(2048).regex(/^https:\/\/[^?#]+[^/?#]$/, 'https URL without query or fragment').nullable(),
} as const;

/**
 * The settings as somebody sends them. SEC-303: at most 500 people in the order, the limit of `people.reorder`, which writes it; not a rule of the stored
 * document (OWN-D176), and a refinement, so that the documents of the interface stay as they are.
 */
export const settingsPatchFields = {
  ...settingsFields,
  peopleOrder: settingsFields.peopleOrder.refine((ids) => ids.length <= 500, { error: 'more than 500 people', params: { code: 'value.too_long' } }),
} as const;

export const SettingsShape = z.strictObject({
  _id: z.literal('settings'),
  ...commonShape,
  ...settingsFields,
  schemaVersion: z.int().min(1),
});
export const SettingsSchema = SettingsShape;

/**
 * OWN-D37 (2026-12-20) removed the setting `unconfirmedNearDays`; undo and redo of older history drop the path.
 */
export const LEGACY_SETTINGS_KEYS = ['unconfirmedNearDays'] as const;

/**
 * OWN-D15: the built-in names the setting `appTitle` could hold before the rename. A stored value equal to one of them was the old default, not an installation name, so
 * undo and redo of an old change set that wrote `/appTitle` map it to `null`. The names are matched, not spelled out: each entry is the FNV-1a hash (32 bit, hex) of one.
 * `LEGACY_APP_TITLE_SAMPLE` is a made-up name that counts as one of them, so that the tests can show the rule.
 */
export const LEGACY_APP_TITLE_SAMPLE = 'Sample Legacy Title';
export const appTitleHash = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
};
export const LEGACY_APP_TITLE_HASHES: readonly string[] = ['65bead65', 'd0db8714', '2b4581e1', 'e599fb36', appTitleHash(LEGACY_APP_TITLE_SAMPLE)];
export const installationNameFromAppTitle = (value: unknown): string | null => (typeof value === 'string' && !LEGACY_APP_TITLE_HASHES.includes(appTitleHash(value)) ? value : null);

/** DM-100 and the defaults table of §2: what migration 0001 writes. */
export const SETTINGS_DEFAULTS = {
  installationName: null,
  timezone: 'America/New_York',
  fiscalYearStartMonth: 10,
  windowMonths: 12,
  hoursPerDay: 7.5,
  dependencySoonDays: 30,
  horizonNotes: [] as { month: string; note: string }[],
  sizeBands: [
    { size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null },
  ] as { size: string; maxDays: number | null }[],
  loadBands: [0.75, 0.9, 1.1, 1.3, 1.5],
  peopleOrder: [] as string[],
  unitDisplay: 'days',
  staleDaysDefault: 30,
  jiraBaseUrl: null,
} as const;

/**
 * OWN-D72 (2026-12-22): `settings.loadBands` went from four thresholds to five (the old band `full` was split into `under` and `full`). The old default becomes the new
 * default. A customised list keeps its four values and gets one more between the first two, halfway (2 decimals), so every edge that was chosen stays where it was;
 * when the first two are only 0.01 apart there is no value between them and the new default is used. A list of any other length is returned as it is.
 * Used where old values are read: undo and redo of older history. (Migration 0023 keeps its own copy: applied scripts are immutable.)
 */
export const LEGACY_LOAD_BANDS = [0.75, 1, 1.25, 1.5] as const;
export function loadBandsFromLegacy<T>(value: T): T | number[] {
  if (!Array.isArray(value) || value.length !== 4) return value;
  const [t0, t1, t2, t3] = value as [number, number, number, number];
  if (LEGACY_LOAD_BANDS.every((threshold, index) => threshold === value[index])) return [...SETTINGS_DEFAULTS.loadBands];
  const between = Math.floor((Math.round(t0 * 100) + Math.round(t1 * 100)) / 2) / 100;
  return between > t0 && between < t1 ? [t0, between, t1, t2, t3] : [...SETTINGS_DEFAULTS.loadBands];
}

// ---- sessions (§3.3) -------------------------------------------------------------------------------------------

export const SessionSchema = z.strictObject({
  _id: Hex64,
  purpose: SessionPurpose,
  userId: ActorId,
  createdAt: Timestamp,
  lastSeenAt: Timestamp,
  idleExpiresAt: Timestamp,
  absoluteExpiresAt: Timestamp,
  amr: z.array(SessionAmr).max(4),
  reauthAt: Timestamp.nullable(),
  ua: z.string().max(120).nullable(),
  ipPrefix: z.string().max(45).nullable(),
  revokedAt: Timestamp.nullable(),
});

// ---- audit (§18, §26) ------------------------------------------------------------------------------------------

export const ActorSchema = z.strictObject({ userId: ActorId, tokenId: TokId.nullable(), name: Name });

/** DM-850: RFC 6901 pointer from the document root; `before` and `after` are JSON values. */
export const DiffEntry = z.strictObject({ path: z.string().max(500), before: z.unknown(), after: z.unknown() });

const ToolName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const JsonObject2K = z
  .object({})
  .catchall(z.unknown())
  .refine((value) => JSON.stringify(value).length <= 2048, { error: 'detail is limited to 2 KiB' });

/** Document-less event types and `sessions` carry no diff (§18 `auditRules`). */
const NO_DIFF_TYPES: readonly string[] = ['export', 'backup', 'migration', 'sessions'];

/**
 * `AuditSchema` for a given list of entity types. The production schema uses the enum of §1.10; tests that audit a
 * test-only entity build a validator with their own list, so the production `AuditEntityType` never names it.
 */
export function makeAuditSchema(entityTypes: readonly [string, ...string[]] = AuditEntityType.options as unknown as [string, ...string[]]) {
  return z
    .strictObject({
      _id: AudId,
      at: Timestamp,
      actor: ActorSchema,
      channel: Channel,
      requestId: RequestId,
      tool: ToolName.nullable(),
      changeSetId: ChsId.nullable(),
      entityType: z.enum(entityTypes),
      entityId: z.string().max(120),
      projectId: PrjId.nullable(),
      action: AuditAction,
      diff: z.array(DiffEntry),
      detail: JsonObject2K.nullable(),
      reason: Reason.nullable(),
      proposalId: PrpId.nullable(),
      cascade: z.boolean(),
      versionAfter: z.int().nullable(),
    })
    .superRefine((record, context) => {
      if (record.diff.length === 0 && !NO_DIFF_TYPES.includes(record.entityType)) {
        context.addIssue({ code: 'custom', message: 'diff is empty', path: ['diff'] });
      }
    });
}
export const AuditSchema = makeAuditSchema();

// ---- change sets and feed (§19.1, §19.2, §25) -----------------------------------------------------------------

const TempId = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const IdOrRef = z.string().max(120);
const JsonObject = z.object({}).catchall(z.unknown());

/** DM-025 shapes, with the entity as a string so the stored form does not name test entities. */
export const StoredOperation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), entity: z.string().max(40), tempId: TempId.optional(), data: JsonObject }),
  z.strictObject({ op: z.literal('update'), entity: z.string().max(40), id: IdOrRef, expectedVersion: z.int().min(1).optional(), data: JsonObject }),
  z.strictObject({ op: z.literal('delete'), entity: z.string().max(40), id: IdOrRef, expectedVersion: z.int().min(1).optional(), detach: z.boolean().optional() }),
]);

export const ChangedEntity = z.strictObject({
  entityType: z.string().max(40),
  entityId: z.string().max(120),
  projectId: PrjId.nullable(),
  action: AuditAction,
  versionBefore: z.int().min(1).nullable(),
  versionAfter: z.int().min(1).nullable(),
});

export const ChangeSetSchema = z.strictObject({
  _id: ChsId,
  seq: z.int().min(1),
  at: Timestamp,
  actor: ActorSchema,
  channel: Channel,
  requestId: RequestId,
  reason: Reason.nullable(),
  proposalId: PrpId.nullable(),
  operations: z.array(StoredOperation).max(500),
  idMap: z.object({}).catchall(z.string()),
  entities: z.array(ChangedEntity).max(1500),
  undoes: ChsId.nullable(),
  undoneBy: ChsId.nullable(),
  redoes: ChsId.nullable(),
  redoneBy: ChsId.nullable(),
  summary: z.string().max(500),
});

const ExternalRef = z.strictObject({ system: text(40), key: text(120), url: z.string().max(2048).nullable(), note: text(200).nullable() });
export const FeedEntity = z.strictObject({
  entityType: z.string().max(40),
  entityId: z.string().max(120),
  projectId: PrjId.nullable(),
  projectKey: z.string().max(64).nullable(),
  action: AuditAction,
  version: z.int().min(1).nullable(),
  label: z.string().max(200),
  changedPaths: z.array(z.string().max(500)).max(50),
  externalRefs: z.array(ExternalRef),
});

export const ChangeFeedSchema = z.strictObject({
  _id: z.int().min(1),
  at: Timestamp,
  changeSetId: ChsId,
  actor: ActorSchema,
  channel: Channel,
  reason: Reason.nullable(),
  proposalId: PrpId.nullable(),
  undoes: ChsId.nullable(),
  redoes: ChsId.nullable(),
  projectIds: z.array(PrjId),
  entities: z.array(FeedEntity).min(1).max(1500),
});

// ---- counters, idempotency, migrations (§19.3, §19.4, §19.7) ----------------------------------------------------

export const CounterSchema = z.strictObject({ _id: z.string().max(40), value: z.int().min(0) });

export const IdempotencyKeySchema = z.strictObject({
  _id: Hex64,
  principalId: z.string().max(120),
  key: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  method: z.string().max(10),
  pathTemplate: z.string().max(200),
  requestHash: Hex64,
  state: IdempotencyState,
  leaseUntil: Timestamp.nullable(),
  status: z.int().nullable(),
  responseHeaders: z.object({}).catchall(z.string()).nullable(),
  responseBody: z.unknown(),
  responseBodyOmitted: z.boolean(),
  changeSetId: ChsId.nullable(),
  entityType: z.string().max(40).nullable(),
  entityId: z.string().max(120).nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
});

const MigrationLock = z.strictObject({ _id: z.literal('__lock'), at: Timestamp, holder: z.string().max(100), expiresAt: Timestamp });
const MigrationApplied = z.strictObject({
  _id: z.string().regex(/^[0-9]{4}-[a-z0-9]+(-[a-z0-9]+)*$/),
  appliedAt: Timestamp,
  appVersion: z.string().max(40),
  checksum: Hex64,
  durationMs: z.int().min(0),
  status: MigrationStatus,
});
export const MigrationSchema = z.union([MigrationLock, MigrationApplied]);


// ---- operations and change-set requests (§25, DM-025) ----------------------------------------------------------

/** `Operation` for a list of operation entities (the production list is `OperationEntity`; tests pass their own). */
export function makeOperationSchema(entities: readonly [string, ...string[]]) {
  const entity = z.enum(entities);
  return z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('create'), entity, tempId: TempId.optional(), data: JsonObject }),
    z.strictObject({ op: z.literal('update'), entity, id: IdOrRef, expectedVersion: z.int().min(1).optional(), data: JsonObject }),
    z.strictObject({ op: z.literal('delete'), entity, id: IdOrRef, expectedVersion: z.int().min(1).optional(), detach: z.boolean().optional() }),
  ]);
}

export function makeChangeSetRequestSchema(entities: readonly [string, ...string[]]) {
  return z.strictObject({ operations: z.array(makeOperationSchema(entities)).min(1).max(500), reason: Reason.optional() });
}
