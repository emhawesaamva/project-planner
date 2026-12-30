// OPS-001, OPS-002, OPS-004, OPS-005, REL-113: the one place that reads the environment.
// `ENV_VARS` is the complete list of variables the application reads in this slice (OPS-700 (6): the variables of
// items not yet built join with the item that reads them); `.env.example` and docs/env-vars.md must list exactly these.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { RATE_DEFAULTS, RATE_TOKEN_VARS, TIME_VARS, timeLimitsOf } from './limits.ts';
import type { RateLimits, TimeLimits } from './limits.ts';

export interface EnvVarSpec {
  name: string;
  /** `all`: required everywhere; `production`: required when NODE_ENV=production; `no`: optional. */
  required: 'all' | 'production' | 'no';
  /** Secret variables may also be given as `<NAME>_FILE` (OPS-002). */
  fileable: boolean;
  /** Fake value for `.env.example`; never a working credential. A production start refuses any value equal to it. */
  example: string;
  comment: string;
  /** Which slice introduced the variable. */
  introducedBy: string;
  /** The example is also a legitimate value (a default), so the production check for an unchanged example skips it. */
  exampleIsValue?: boolean;
}

export const ENV_VARS: readonly EnvVarSpec[] = [
  { name: 'NODE_ENV', required: 'all', fileable: false, example: 'development', comment: 'development | test | production', introducedBy: 'P0' },
  { name: 'PP_PUBLIC_BASE_URL', required: 'all', fileable: false, example: 'https://pp.example.org', comment: 'Public origin (cookie scope, CSRF Origin check, links); https required in production', introducedBy: 'P0' },
  { name: 'PP_PUBLIC_HOSTNAMES', required: 'no', fileable: false, example: 'pp.example.org', comment: 'Comma list of accepted Host values; default is the host of PP_PUBLIC_BASE_URL', introducedBy: 'P0' },
  { name: 'PP_HOST', required: 'no', fileable: false, example: '127.0.0.1', comment: 'Bind address (127.0.0.1 outside a container)', introducedBy: 'P0' },
  { name: 'PP_PORT', required: 'no', fileable: false, example: '3000', comment: 'Bind port', introducedBy: 'P0' },
  { name: 'PP_MONGODB_URI', required: 'all', fileable: false, example: 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', comment: 'Connection string without credentials', introducedBy: 'P0' },
  { name: 'PP_MONGODB_DB', required: 'no', fileable: false, example: 'pp_dev', comment: 'Database name (default pp)', introducedBy: 'P0' },
  { name: 'PP_MONGODB_USERNAME', required: 'production', fileable: false, example: 'pp_app', comment: 'Application database user (readWrite on its database only)', introducedBy: 'P0' },
  { name: 'PP_MONGODB_PASSWORD', required: 'production', fileable: true, example: 'change-me-fake-db-password', comment: 'Application database password (or PP_MONGODB_PASSWORD_FILE)', introducedBy: 'P0' },
  { name: 'PP_APP_PASSWORD', required: 'production', fileable: true, example: 'change-me-fake', comment: 'The single web password of simple access mode, 12 characters or more in production (or PP_APP_PASSWORD_FILE)', introducedBy: 'P0' },
  { name: 'PP_API_TOKEN', required: 'no', fileable: true, example: 'change-me-fake-token', comment: 'The single API and MCP token: pp_ plus 32 or more URL-safe characters; unset turns token access off (or PP_API_TOKEN_FILE)', introducedBy: 'P0' },
  { name: 'PP_SESSION_SECRET', required: 'all', fileable: true, example: 'change-me-fake-session-secret-needs-32-bytes-or-more', comment: 'HMAC key for CSRF tokens, 32 bytes or more in production (or PP_SESSION_SECRET_FILE)', introducedBy: 'P0' },
  { name: 'PP_TRUSTED_PROXY', required: 'production', fileable: false, example: '172.28.0.2', comment: 'Address or CIDR of the reverse proxy whose X-Forwarded headers are trusted', introducedBy: 'P0' },
  { name: 'PP_RATE_GLOBAL_PER_MIN', required: 'no', fileable: false, example: '300', comment: 'Simple access mode (REL-116): requests per minute per client IP across /api and /mcp, an integer from 60 to 6000 (default 300)', introducedBy: 'R1-ACCESS', exampleIsValue: true },
  { name: 'PP_RATE_LIMIT_ENABLED', required: 'no', fileable: false, example: 'true', comment: 'false switches the per-class limits off and is accepted only when NODE_ENV=test (SEC-344); default true', introducedBy: 'R4-SECURITY', exampleIsValue: true },
  { name: 'PP_RATE_TOKEN_READ_PER_MIN', required: 'no', fileable: false, example: '240', comment: 'Lowers the reads per minute of the API token (SEC-210), an integer from 1 to 240; it cannot raise them (default 240)', introducedBy: 'R4-SECURITY', exampleIsValue: true },
  { name: 'PP_RATE_TOKEN_WRITE_PER_MIN', required: 'no', fileable: false, example: '60', comment: 'Lowers the writes per minute of the API token (SEC-210), an integer from 1 to 60; it cannot raise them (default 60)', introducedBy: 'R4-SECURITY', exampleIsValue: true },
  { name: 'PP_RATE_TOKEN_HEAVY_PER_MIN', required: 'no', fileable: false, example: '20', comment: 'Lowers the heavy calls per minute of the API token (SEC-210), an integer from 1 to 20; it cannot raise them (default 20)', introducedBy: 'R4-SECURITY', exampleIsValue: true },
  { name: 'PP_RATE_TOKEN_CONCURRENCY', required: 'no', fileable: false, example: '8', comment: 'Lowers the requests of the API token in flight at one time (SEC-210), an integer from 1 to 8; it cannot raise them (default 8)', introducedBy: 'R4-SECURITY', exampleIsValue: true },
  { name: 'PP_REQUEST_TIMEOUT_SECONDS', required: 'no', fileable: false, example: '25', comment: 'Seconds after which a request may begin no more database work and save nothing, an integer from 1 to 25 (default 25); it is answered 504 after 9 seconds at the latest', introducedBy: 'OWNER-2026-12-30', exampleIsValue: true },
  { name: 'PP_DB_TIMEOUT_SECONDS', required: 'no', fileable: false, example: '10', comment: 'Seconds one database call may wait for a connection, and for its answer, an integer from 1 to 25 (default 10)', introducedBy: 'OWNER-2026-12-30', exampleIsValue: true },
  { name: 'PP_MCP_ENABLED', required: 'no', fileable: false, example: 'true', comment: 'false makes every /mcp request 503 mcp_disabled (SEC-213); default true', introducedBy: 'P12b', exampleIsValue: true },
  { name: 'PP_MCP_READONLY', required: 'no', fileable: false, example: 'false', comment: 'true hides and refuses mutating MCP tools with read_only_mode (SEC-213); default false', introducedBy: 'P12b', exampleIsValue: true },
  { name: 'PP_MCP_ALLOWED_ORIGINS', required: 'no', fileable: false, example: 'https://pp.example.org', comment: 'Comma list of allowed Origin values for /mcp (SEC-342); default empty', introducedBy: 'P12b' },
  { name: 'PP_LOG_LEVEL', required: 'no', fileable: false, example: 'info', comment: 'pino log level (default info)', introducedBy: 'P0' },
  { name: 'PP_TEST_NOW', required: 'no', fileable: false, example: '2026-12-04T09:00:00Z', comment: 'Fixed "now" for tests; ignored unless NODE_ENV=test', introducedBy: 'P0' },
  { name: 'PP_LIVE_WIKI_ROOT', required: 'no', fileable: false, example: '/path/to/legacy-wiki', comment: 'Tooling only (guard:wiki): path of the legacy wiki checkout; no default, never read by the api', introducedBy: 'P0' },
  { name: 'PP_BACKUP_AGE_RECIPIENT', required: 'no', fileable: false, example: 'age1examplepublicrecipientxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', comment: 'Tooling only (deploy/backup): PUBLIC age key the nightly backup is encrypted to; mac-setup.sh prints it, the private key stays with the owner', introducedBy: 'R4-BACKUP' },
  { name: 'PP_BACKUP_KEEP_DAILY', required: 'no', fileable: false, example: '14', comment: 'Tooling only (deploy/backup): daily backups kept (default 14)', introducedBy: 'R4-BACKUP', exampleIsValue: true },
  { name: 'PP_BACKUP_KEEP_WEEKLY', required: 'no', fileable: false, example: '8', comment: 'Tooling only (deploy/backup): weekly backups kept, made on Sundays (default 8)', introducedBy: 'R4-BACKUP', exampleIsValue: true },
  { name: 'PP_BACKUP_KEEP_MONTHLY', required: 'no', fileable: false, example: '12', comment: 'Tooling only (deploy/backup): monthly backups kept, made on the 1st (default 12)', introducedBy: 'R4-BACKUP', exampleIsValue: true },
  { name: 'PP_STATUS_DIR', required: 'no', fileable: false, example: '/backups/status', comment: 'Folder of the backup job\'s last-run.json, read by the api for the backup status in Settings; default in production ~/apps/pm/backups/status, elsewhere none', introducedBy: 'R4-BACKUP', exampleIsValue: true },
];

/** Variables the api process itself reads (the tooling variables are read by scripts only, OPS-005). */
export const TOOLING_ONLY_VARS = ['PP_LIVE_WIKI_ROOT', 'PP_BACKUP_AGE_RECIPIENT', 'PP_BACKUP_KEEP_DAILY', 'PP_BACKUP_KEEP_WEEKLY', 'PP_BACKUP_KEEP_MONTHLY'] as const;

export interface EnvProblem {
  name: string;
  message: string;
}

/** Thrown with every problem found; messages name the variable and never contain its value (OPS-001). */
export class EnvValidationError extends Error {
  readonly problems: readonly EnvProblem[];
  constructor(problems: readonly EnvProblem[]) {
    super(`invalid environment: ${problems.map((p) => `${p.name}: ${p.message}`).join('; ')}`);
    this.name = 'EnvValidationError';
    this.problems = problems;
  }
}

export interface Env {
  nodeEnv: 'development' | 'test' | 'production';
  publicBaseUrl: string;
  publicHostnames: string[];
  mcpEnabled: boolean;
  mcpReadonly: boolean;
  mcpAllowedOrigins: string[];
  host: string;
  port: number;
  mongodbUri: string;
  mongodbDb: string;
  mongodbUsername: string | null;
  mongodbPassword: string | null;
  appPassword: string | null;
  apiToken: string | null;
  sessionSecret: string;
  trustedProxy: string | null;
  /** REL-116: the global per-IP request limit per minute. */
  rateGlobalPerMin: number;
  /** SEC-210 (OWN-D158): the per-class limits of the session and of the token. */
  rateLimits: RateLimits;
  /** Owner 2026-12-30: how long a request and a database call may take. */
  timeLimits: TimeLimits;
  logLevel: string;
  /** OPS-350, OWN-D133: where the backup job writes `last-run.json`; null: no backups here. */
  statusDir: string | null;
  /** Fixed clock for tests; null unless NODE_ENV=test (honoured only there). */
  testNow: Date | null;
  /** Problems that are errors in production and warnings elsewhere (REL-113). */
  warnings: EnvProblem[];
}

const TOKEN_SHAPE = /^pp_[A-Za-z0-9_-]{32,}$/;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

export type FileReader = (path: string) => string;

function readValue(
  spec: EnvVarSpec,
  source: Readonly<Record<string, string | undefined>>,
  readFile: FileReader,
  problems: EnvProblem[],
): string | undefined {
  const direct = source[spec.name];
  const filePath = spec.fileable ? source[`${spec.name}_FILE`] : undefined;
  const hasDirect = direct !== undefined && direct !== '';
  const hasFile = filePath !== undefined && filePath !== '';
  if (hasDirect && hasFile) {
    problems.push({ name: spec.name, message: `both ${spec.name} and ${spec.name}_FILE are set; set exactly one` });
    return undefined;
  }
  if (hasFile) {
    try {
      return readFile(filePath).trim();
    } catch {
      problems.push({ name: `${spec.name}_FILE`, message: 'the file cannot be read' });
      return undefined;
    }
  }
  return hasDirect ? direct : undefined;
}

/** Validates the environment. Throws `EnvValidationError` naming every bad variable. Pure apart from `readFile`. */
export function loadEnv(
  source: Readonly<Record<string, string | undefined>>,
  readFile: FileReader = (path) => readFileSync(path, 'utf8'),
): Env {
  const problems: EnvProblem[] = [];
  const values = new Map<string, string>();
  for (const spec of ENV_VARS) {
    const value = readValue(spec, source, readFile, problems);
    if (value !== undefined) values.set(spec.name, value);
  }

  const nodeEnvRaw = values.get('NODE_ENV');
  let nodeEnv: Env['nodeEnv'] = 'development';
  if (nodeEnvRaw === undefined) {
    problems.push({ name: 'NODE_ENV', message: 'is required (development, test or production)' });
  } else if (nodeEnvRaw === 'development' || nodeEnvRaw === 'test' || nodeEnvRaw === 'production') {
    nodeEnv = nodeEnvRaw;
  } else {
    problems.push({ name: 'NODE_ENV', message: 'must be development, test or production' });
  }
  const production = nodeEnv === 'production';

  for (const spec of ENV_VARS) {
    const needed = spec.required === 'all' || (spec.required === 'production' && production);
    if (needed && !values.has(spec.name) && !problems.some((p) => p.name === spec.name)) {
      problems.push({ name: spec.name, message: 'is required' });
    }
  }

  const warnings: EnvProblem[] = [];
  // Production constraints (OPS-005, REL-113) are errors in production and warnings elsewhere.
  const constraint = (name: string, message: string): void => {
    (production ? problems : warnings).push({ name, message });
  };

  const baseUrl = values.get('PP_PUBLIC_BASE_URL');
  if (baseUrl !== undefined) {
    let protocol = '';
    try {
      protocol = new URL(baseUrl).protocol;
    } catch {
      problems.push({ name: 'PP_PUBLIC_BASE_URL', message: 'is not a URL' });
    }
    if (protocol !== '' && protocol !== 'http:' && protocol !== 'https:') {
      problems.push({ name: 'PP_PUBLIC_BASE_URL', message: 'must be an http or https URL' });
    } else if (protocol === 'http:' && production) {
      problems.push({ name: 'PP_PUBLIC_BASE_URL', message: 'must be https in production' }); // development runs on http://127.0.0.1
    }
  }

  const portRaw = values.get('PP_PORT');
  let port = 3000;
  if (portRaw !== undefined) {
    const parsed = Number(portRaw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) port = parsed;
    else problems.push({ name: 'PP_PORT', message: 'must be an integer between 0 and 65535' });
  }

  const rateRaw = values.get('PP_RATE_GLOBAL_PER_MIN');
  let rateGlobalPerMin = 300;
  if (rateRaw !== undefined) {
    const parsed = Number(rateRaw);
    if (/^\d+$/.test(rateRaw) && parsed >= 60 && parsed <= 6000) rateGlobalPerMin = parsed;
    else problems.push({ name: 'PP_RATE_GLOBAL_PER_MIN', message: 'must be an integer from 60 to 6000' });
  }

  // SEC-344: the per-class limits are on everywhere; only a test process may switch them off.
  const rateEnabledRaw = values.get('PP_RATE_LIMIT_ENABLED')?.toLowerCase();
  if (rateEnabledRaw !== undefined && rateEnabledRaw !== 'true' && rateEnabledRaw !== 'false') {
    problems.push({ name: 'PP_RATE_LIMIT_ENABLED', message: 'must be true or false' });
  } else if (rateEnabledRaw === 'false' && nodeEnv !== 'test') {
    problems.push({ name: 'PP_RATE_LIMIT_ENABLED', message: 'may be false only when NODE_ENV=test' });
  }
  // SEC-210, OPS-007: a deployment lowers the token's limits, never raises them.
  const tokenLimits = { ...RATE_DEFAULTS.token };
  for (const { name, member } of RATE_TOKEN_VARS) {
    const raw = values.get(name);
    if (raw === undefined) continue;
    const parsed = Number(raw);
    if (/^\d+$/.test(raw) && parsed >= 1 && parsed <= RATE_DEFAULTS.token[member]) tokenLimits[member] = parsed;
    else problems.push({ name, message: `must be an integer from 1 to ${RATE_DEFAULTS.token[member]}` });
  }
  const rateLimits: RateLimits = { enabled: rateEnabledRaw !== 'false', session: { ...RATE_DEFAULTS.session }, token: tokenLimits };

  const seconds = (spec: (typeof TIME_VARS)[keyof typeof TIME_VARS]): number => {
    const raw = values.get(spec.name);
    if (raw === undefined) return spec.default;
    const parsed = Number(raw);
    if (/^\d+$/.test(raw) && parsed >= spec.min && parsed <= spec.max) return parsed;
    problems.push({ name: spec.name, message: `must be an integer from ${spec.min} to ${spec.max}` });
    return spec.default;
  };
  const timeLimits = timeLimitsOf({ request: seconds(TIME_VARS.request), database: seconds(TIME_VARS.database) });

  const logLevel = values.get('PP_LOG_LEVEL') ?? 'info';
  if (!LOG_LEVELS.includes(logLevel)) {
    problems.push({ name: 'PP_LOG_LEVEL', message: `must be one of ${LOG_LEVELS.join(', ')}` });
  }

  // pp-backup.sh keeps its folder beside the env file, which is ~/apps/pm/.env on the server; a development machine and the tests have no default
  const statusDir = values.get('PP_STATUS_DIR') ?? (production ? join(homedir(), 'apps/pm/backups/status') : null);
  if (statusDir !== null && !isAbsolute(statusDir)) problems.push({ name: 'PP_STATUS_DIR', message: 'must be an absolute path' });

  const sessionSecret = values.get('PP_SESSION_SECRET');
  if (sessionSecret !== undefined && Buffer.byteLength(sessionSecret, 'utf8') < 32) {
    constraint('PP_SESSION_SECRET', 'must be at least 32 bytes');
  }

  const appPassword = values.get('PP_APP_PASSWORD');
  if (production && appPassword !== undefined && [...appPassword].length < 12) {
    problems.push({ name: 'PP_APP_PASSWORD', message: 'must be at least 12 characters' });
  } else if (!production && appPassword !== undefined && [...appPassword].length < 12) {
    warnings.push({ name: 'PP_APP_PASSWORD', message: 'is shorter than 12 characters' });
  }

  const apiToken = values.get('PP_API_TOKEN');
  if (apiToken !== undefined && !TOKEN_SHAPE.test(apiToken)) {
    constraint('PP_API_TOKEN', 'must be pp_ followed by at least 32 characters from A-Z a-z 0-9 _ -');
  }

  if (production) {
    // OPS-005: a value equal to a known example string is refused.
    for (const spec of ENV_VARS) {
      if (spec.name === 'NODE_ENV' || TOOLING_ONLY_VARS.includes(spec.name as (typeof TOOLING_ONLY_VARS)[number])) continue;
      if (!spec.exampleIsValue && values.get(spec.name) === spec.example && !problems.some((p) => p.name === spec.name)) {
        problems.push({ name: spec.name, message: 'still holds the example value from .env.example' });
      }
    }
    // SEC-010: development passwords never reach production.
    for (const name of Object.keys(source)) {
      if (name.startsWith('PP_DEV_PASSWORD_') && source[name] !== undefined && source[name] !== '') {
        problems.push({ name, message: 'must not be set in production' });
      }
    }
  }

  const testNowRaw = values.get('PP_TEST_NOW');
  let testNow: Date | null = null;
  if (testNowRaw !== undefined && nodeEnv === 'test') {
    const parsed = new Date(testNowRaw);
    if (Number.isNaN(parsed.getTime())) problems.push({ name: 'PP_TEST_NOW', message: 'is not an ISO-8601 instant' });
    else testNow = parsed;
  }

  if (problems.length > 0) throw new EnvValidationError(problems);

  const defaultHost = new URL(baseUrl ?? 'http://127.0.0.1').host;
  return {
    nodeEnv,
    publicBaseUrl: baseUrl ?? '',
    publicHostnames: (values.get('PP_PUBLIC_HOSTNAMES') ?? defaultHost).split(',').map((h) => h.trim()).filter(Boolean),
    mcpEnabled: (values.get('PP_MCP_ENABLED') ?? 'true').toLowerCase() !== 'false',
    mcpReadonly: (values.get('PP_MCP_READONLY') ?? 'false').toLowerCase() === 'true',
    mcpAllowedOrigins: (values.get('PP_MCP_ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim()).filter(Boolean),
    host: values.get('PP_HOST') ?? '127.0.0.1',
    port,
    mongodbUri: values.get('PP_MONGODB_URI') ?? '',
    mongodbDb: values.get('PP_MONGODB_DB') ?? 'pp',
    mongodbUsername: values.get('PP_MONGODB_USERNAME') ?? null,
    mongodbPassword: values.get('PP_MONGODB_PASSWORD') ?? null,
    appPassword: appPassword ?? null,
    apiToken: apiToken ?? null,
    sessionSecret: sessionSecret ?? '',
    trustedProxy: values.get('PP_TRUSTED_PROXY') ?? null,
    rateGlobalPerMin,
    rateLimits,
    timeLimits,
    logLevel,
    statusDir,
    testNow,
    warnings,
  };
}
