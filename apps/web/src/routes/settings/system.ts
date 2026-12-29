// OWN-D158 (OPS-410, UI 4.14): Settings, System. Pure logic only (no React, no I/O): the words of each line of the page, from the answer of
// `system.status`. The page shows the state of the server and changes nothing.
import type { components } from '../../api/generated/schema';
import { backupTime } from './settings.ts';

export type SystemStatus = components['schemas']['SystemStatusData'];

const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

/** `512 bytes`, `5.2 MB`, `20.0 GB`. */
export function bytesText(bytes: number | null): string {
  if (bytes === null) return 'not known';
  if (bytes < 1024) return plural(bytes, 'byte');
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** `under a minute`, `45 minutes`, `13 hours`, `2 days 3 hours`. */
export function uptimeText(seconds: number): string {
  if (seconds < 60) return 'under a minute';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  const rest = hours % 24;
  return `${plural(Math.floor(hours / 24), 'day')}${rest > 0 ? ` ${plural(rest, 'hour')}` : ''}`;
}

export interface SystemRow { id: string; label: string; text: string; warning?: boolean }
export interface SystemGroup { id: string; title: string; note?: string; rows: SystemRow[] }

const MAC_WORDS: Record<SystemStatus['backup']['macCopy'], string> = {
  ok: 'the copy on your Mac is good',
  quarantined: 'a copy on your Mac failed its check',
  pull_failed: 'the last pull to your Mac did not complete',
  stale: 'your Mac has not reported for more than 3 days',
  never: 'your Mac has not reported yet',
  unreadable: "the Mac's report cannot be read",
};

/** The one backup line of the page; the two lines with their details are in General (OWN-D133, OWN-D149). */
export function systemBackupLine(backup: SystemStatus['backup'], timezone: string): { text: string; warning: boolean } {
  if (!backup.configured) return { text: 'Backups are not set up on this server.', warning: false };
  const run = backup.state === 'failed' ? 'the last run failed' : backup.state === 'interrupted' ? 'the last run did not finish' : backup.state === 'unknown' ? 'the result of the last run cannot be read' : backup.state === 'running' ? 'a run is under way' : null;
  const last = backup.lastSuccessAt === null || backup.ageHours === null ? 'There is no good backup'
    : `Last good backup: ${backupTime(backup.lastSuccessAt, timezone)}, ${backup.ageHours === 0 ? 'less than an hour ago' : `${plural(backup.ageHours, 'hour')} ago`}${backup.fresh ? '' : `, older than ${backup.maxAgeHours} hours`}`;
  const text = `${last}${run ? `; ${run}` : ''}; ${MAC_WORDS[backup.macCopy]}.`;
  const good = backup.lastSuccessAt !== null && backup.fresh && (backup.state === 'success' || backup.state === 'running') && backup.macCopy === 'ok';
  return { text, warning: !good };
}

const perMinute = (limits: { read: number; write: number; heavy: number }): string => `${limits.read.toLocaleString('en-US')} reads, ${limits.write.toLocaleString('en-US')} writes and ${limits.heavy.toLocaleString('en-US')} heavy calls a minute`;

/** Every line of the page, group by group, in the order shown. */
export function systemGroups(status: SystemStatus, timezone: string): SystemGroup[] {
  const { app, runtime, database, events, auth, rateLimits, switches } = status;
  const counts = events.last24h;
  const schemaOk = app.schemaVersion === app.expectedSchemaVersion && app.pendingMigrations.length === 0;
  const backup = systemBackupLine(status.backup, timezone);
  return [
    {
      id: 'application', title: 'Application',
      rows: [
        { id: 'version', label: 'Version', text: `${app.version}, commit ${app.commit}, API ${app.apiVersion}` },
        { id: 'environment', label: 'Environment', text: app.environment },
        { id: 'started', label: 'Running since', text: `${backupTime(app.startedAt, timezone)} (${uptimeText(app.uptimeSeconds)})` },
        { id: 'log-level', label: 'Log level', text: app.logLevel, warning: app.logLevel !== 'info' },
        { id: 'node', label: 'Node.js', text: runtime.node },
        { id: 'disk', label: 'Free disk space', text: bytesText(runtime.freeDiskBytes) },
      ],
    },
    {
      id: 'database', title: 'Database',
      rows: [
        { id: 'reachable', label: 'State', text: database.reachable ? 'Answers' : 'Does not answer', warning: !database.reachable },
        { id: 'schema', label: 'Schema version', text: app.schemaVersion === null ? `not known (this version expects ${app.expectedSchemaVersion})` : app.schemaVersion === app.expectedSchemaVersion ? `${app.schemaVersion}, as this version expects` : `${app.schemaVersion}; this version expects ${app.expectedSchemaVersion}`, warning: !schemaOk },
        { id: 'pending', label: 'Migrations not applied', text: app.pendingMigrations.length === 0 ? 'None' : app.pendingMigrations.join(', '), warning: app.pendingMigrations.length > 0 },
        { id: 'last-migration', label: 'Last migration', text: app.lastMigration ? `${app.lastMigration.id}, applied ${backupTime(app.lastMigration.appliedAt, timezone)}` : 'not known' },
        { id: 'mongodb', label: 'MongoDB', text: runtime.mongodb ?? 'not known' },
        { id: 'size', label: 'Size', text: bytesText(database.sizeBytes) },
      ],
    },
    {
      id: 'events', title: 'Last 24 hours', note: `Counted on this server since ${backupTime(counts.since, timezone)}; a restart starts the count again.`,
      rows: [
        { id: 'failed-logins', label: 'Sign-ins that failed', text: String(counts.failedLogins) },
        { id: 'throttled-logins', label: 'Sign-ins blocked after too many tries', text: String(counts.throttledLogins), warning: counts.throttledLogins > 0 },
        { id: 'refused-tokens', label: 'Tokens refused', text: String(counts.refusedTokens) },
        { id: 'rate-limit-hits', label: 'Requests refused for a limit', text: String(counts.rateLimitHits) },
        { id: 'forbidden', label: 'Requests refused as not allowed', text: String(counts.forbidden) },
        { id: 'errors', label: 'Unexpected errors', text: String(counts.errors), warning: counts.errors > 0 },
      ],
    },
    {
      id: 'access', title: 'Access and limits',
      rows: [
        { id: 'sessions', label: 'Browser sessions', text: auth.sessions === null ? 'not known' : `${plural(auth.sessions, 'session')} not yet expired` },
        { id: 'api-token', label: 'API token', text: switches.apiToken ? 'Set' : 'Not set: the API and the connector accept no token', warning: !switches.apiToken },
        { id: 'mcp', label: 'Connector (MCP)', text: !switches.mcpEnabled ? 'Switched off' : switches.mcpReadOnly ? 'On, read-only' : 'On', warning: !switches.mcpEnabled || switches.mcpReadOnly },
        { id: 'limits-session', label: 'Limits of a browser session', text: rateLimits.enabled ? perMinute(rateLimits.session) : 'Switched off', warning: !rateLimits.enabled },
        { id: 'limits-token', label: 'Limits of the API token', text: rateLimits.enabled ? `${perMinute(rateLimits.token)}; ${rateLimits.token.inFlight} at one time (${rateLimits.tokenInFlightNow} now)` : 'Switched off', warning: !rateLimits.enabled },
        { id: 'limits-address', label: 'Limit per address', text: `${rateLimits.perAddress.toLocaleString('en-US')} requests a minute` },
        { id: 'non-default', label: 'Limits not at their default', text: switches.nonDefaultLimits.length === 0 ? 'None' : switches.nonDefaultLimits.map((limit) => `${limit.name} = ${limit.value} (default ${limit.default})`).join('; ') },
      ],
    },
    { id: 'backup', title: 'Backup', rows: [{ id: 'backup-line', label: 'Backup', text: backup.text, warning: backup.warning }] },
  ];
}

/** OWN-D166: what stands under "To look at" when the server names nothing: a line marked with a warning is never contradicted. */
export const noNotice = (groups: readonly SystemGroup[]): string => (groups.some((group) => group.rows.some((row) => row.warning)) ? 'See the lines marked Warning below.' : 'Nothing needs your attention.');

/** The collections with their counts, largest first, then by name. */
export const collectionRows = (status: SystemStatus): { name: string; count: number }[] => [...status.database.collections].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
