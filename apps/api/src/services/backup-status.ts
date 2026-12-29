// OWN-D133 (OPS-350, OPS-352): `system.backupStatus`. Reads `last-run.json`, which deploy/backup/pp-backup.sh writes, on every call: no cache, no write. Only the
// members below leave the server; the error text, the hash, the archive name and the folder never do. The checks are those of `checkStatus` in
// deploy/backup/backup-lib.mjs without the ones of the files themselves, which `verify-prod.sh` makes.
//
// OWN-D149 (R3-BACKUPCHECK): `macCopy` is what the owner's Mac last said about its own copies, in `mac-copy.json` of the same folder. The Mac writes that file
// over ssh after every pull (deploy/backup/mac-pull.sh), so here it is input from another machine: read on request only, never followed as a link, never
// executed, limited in size, held to a strict shape, and believed only when the set it names is one this server made. Whatever fails reads as `unreadable`,
// never as good. The rules are those of `macCopyState` in deploy/backup/backup-lib.mjs (a test compares the two).
import { constants } from 'node:fs';
import { lstat, open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { DomainError } from '../problem/problem.ts';
import { authorize } from './authorize.ts';
import type { Clock } from './clock.ts';
import type { AccessContext, Actor } from './context.ts';

/** OPS-352. The same limit as MAX_AGE_HOURS in deploy/backup/backup-lib.mjs (a test compares the two). */
export const BACKUP_MAX_AGE_HOURS = 36;
/** A run still "running" after this long has died without saying so (STUCK_HOURS there). */
const STUCK_HOURS = 3;
export const BACKUP_STATES = ['success', 'failed', 'running', 'interrupted', 'unknown', 'not_configured'] as const;
export type BackupState = (typeof BACKUP_STATES)[number];

/** OWN-D149. The first three are the Mac's own words; `stale`, `never` and `unreadable` are this server's. */
export const MAC_COPY_STATES = ['ok', 'quarantined', 'pull_failed', 'stale', 'never', 'unreadable'] as const;
export type MacCopyState = (typeof MAC_COPY_STATES)[number];
/** Silence for longer than this is `stale` (MAC_SILENT_DAYS in backup-lib.mjs). */
export const MAC_SILENT_DAYS = 3;
/** The report is about 150 bytes (MAC_REPORT_MAX_BYTES there). */
export const MAC_REPORT_MAX_BYTES = 1024;
/** A report dated further in the future than this is not believed (MAC_CLOCK_TOLERANCE_MINUTES there). */
export const MAC_CLOCK_TOLERANCE_MINUTES = 5;
const HISTORY_MAX_BYTES = 1 << 20;

export interface MacCopy {
  state: MacCopyState;
  /** When the Mac wrote its report; null for `never` and `unreadable`. */
  checkedAt: string | null;
  /** The newest set on the Mac that matched its manifest; null when the Mac holds none, and for `stale`, `never` and `unreadable`. */
  newestSet: string | null;
  sets: number | null;
  /** Whether that set is the newest good backup of this server; null when either is unknown. */
  holdsNewest: boolean | null;
  /** Whole days since the report. */
  silentDays: number | null;
}

export interface BackupStatus {
  configured: boolean;
  state: BackupState;
  lastSuccessAt: string | null;
  backupName: string | null;
  ageHours: number | null;
  fresh: boolean;
  maxAgeHours: number;
  macCopy: MacCopy;
}

export interface BackupStatusService {
  get(ctx: { access: AccessContext; actor: Actor }): Promise<BackupStatus>;
}

const SET_NAME = /^pp-\d{8}T\d{6}Z-[dwm]$/;
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** Exactly the five members the Mac may send; an unknown member refuses the whole report. */
const MacReport = z.strictObject({
  formatVersion: z.literal(1),
  at: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/),
  result: z.enum(['ok', 'quarantined', 'pull_failed']),
  newestSet: z.string().regex(SET_NAME).nullable(),
  sets: z.int().min(0).max(10_000),
});

const NO_REPORT = { checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null };
const NEVER: MacCopy = { state: 'never', ...NO_REPORT };
const UNREADABLE: MacCopy = { state: 'unreadable', ...NO_REPORT };

/**
 * A small regular file as text; `null` when there is none; `undefined` when it is a link, not a file, too large or unreadable. O_NOFOLLOW: a link is never
 * followed, so the read cannot leave the status folder. O_NONBLOCK: a named pipe put there cannot hold the request.
 */
async function readSmall(path: string, maxBytes: number): Promise<string | null | undefined> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return (error as { code?: unknown }).code === 'ENOENT' ? null : undefined;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) return undefined;
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(maxBytes + 1), 0, maxBytes + 1, 0);
    return bytesRead > maxBytes ? undefined : buffer.toString('utf8', 0, bytesRead);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/** Did this server make the set? It is in the backup folder (the parent of the status folder), or the status files name it as a good backup (the last 90 runs). */
async function madeHere(statusDir: string, set: string, lastRun: Record<string, unknown>): Promise<boolean> {
  if (record(lastRun.lastSuccess).backup === set) return true;
  try {
    if ((await lstat(join(dirname(statusDir), `${set}.manifest.json`))).isFile()) return true; // `set` has the set pattern: no separator, no dot-dot
  } catch { /* not in the folder */ }
  return ((await readSmall(join(statusDir, 'history.jsonl'), HISTORY_MAX_BYTES)) ?? '').split('\n').some((line) => {
    try {
      return record(record(JSON.parse(line)).lastSuccess).backup === set;
    } catch {
      return false;
    }
  });
}

async function readMacCopy(statusDir: string, now: Date, lastRun: Record<string, unknown>): Promise<MacCopy> {
  const text = await readSmall(join(statusDir, 'mac-copy.json'), MAC_REPORT_MAX_BYTES);
  if (text === null) return NEVER;
  if (text === undefined) return UNREADABLE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return UNREADABLE;
  }
  const report = MacReport.safeParse(parsed);
  if (!report.success) return UNREADABLE;
  const { at, result, newestSet, sets } = report.data;
  const age = now.getTime() - Date.parse(at);
  if (Number.isNaN(age) || age < -MAC_CLOCK_TOLERANCE_MINUTES * 60_000 || (newestSet === null) !== (sets === 0)) return UNREADABLE;
  const said = { checkedAt: new Date(at).toISOString(), silentDays: Math.max(0, Math.floor(age / 86_400_000)) };
  // an old report says nothing about today: only how long the Mac has been silent leaves the server
  if (age > MAC_SILENT_DAYS * 86_400_000) return { state: 'stale', ...NO_REPORT, ...said };
  if (newestSet !== null && !(await madeHere(statusDir, newestSet, lastRun))) return UNREADABLE;
  const newestHere = record(lastRun.lastSuccess).backup;
  return { state: result, ...said, newestSet, sets, holdsNewest: typeof newestHere === 'string' && SET_NAME.test(newestHere) ? newestHere === newestSet : null };
}

export function createBackupStatusService(deps: { statusDir: string | null; clock: Clock }): BackupStatusService {
  type Server = Omit<BackupStatus, 'macCopy'>;
  const without = (state: BackupState): Server => ({ configured: state !== 'not_configured', state, lastSuccessAt: null, backupName: null, ageHours: null, fresh: false, maxAgeHours: BACKUP_MAX_AGE_HOURS });
  const hoursSince = (stamp: unknown): number => (typeof stamp === 'string' ? (deps.clock.now().getTime() - Date.parse(stamp)) / 3_600_000 : Number.NaN);
  const server = (status: Record<string, unknown>): Server => {
    const state: BackupState =
      status.state === 'success' || status.state === 'failed' ? status.state
      : status.state === 'running' ? (hoursSince(status.startedAt) < STUCK_HOURS ? 'running' : 'interrupted')
      : 'unknown';
    const { backup, at } = record(status.lastSuccess);
    const age = hoursSince(at);
    if (typeof backup !== 'string' || !SET_NAME.test(backup) || Number.isNaN(age)) return without(state);
    return {
      ...without(state),
      lastSuccessAt: new Date(String(at)).toISOString(),
      backupName: backup,
      ageHours: Math.max(0, Math.floor(age)),
      fresh: age >= -1 && age <= BACKUP_MAX_AGE_HOURS, // a time in the future is a wrong clock, not a fresh backup
    };
  };
  return {
    async get(ctx) {
      authorize(ctx.actor, 'system.backupStatus');
      if (ctx.access.role !== 'owner') throw new DomainError('forbidden', { detail: 'Only the owner can see the backup status.' });
      if (deps.statusDir === null) return { ...without('not_configured'), macCopy: NEVER };
      let status: Record<string, unknown>;
      try {
        status = record(JSON.parse(await readFile(join(deps.statusDir, 'last-run.json'), 'utf8')));
      } catch (error) {
        // a server that makes no backups has no copy to report on; with an unreadable status the Mac's report is still read, against the folder alone
        if ((error as { code?: unknown }).code === 'ENOENT') return { ...without('not_configured'), macCopy: NEVER };
        return { ...without('unknown'), macCopy: await readMacCopy(deps.statusDir, deps.clock.now(), {}) };
      }
      return { ...server(status), macCopy: await readMacCopy(deps.statusDir, deps.clock.now(), status) };
    },
  };
}
