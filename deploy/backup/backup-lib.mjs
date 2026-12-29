// The file side of the backups (R4-BACKUP, OWN-D110): names, manifest, retention and status. Used by the scripts next to it on the server and, as an
// installed copy, on the owner's Mac, so it needs Node only (no packages). It prints names, sizes and hashes; `mongo-config` alone prints a secret, and
// only into the pipe that feeds the Mongo tools inside the container (never an argument, never a file on the host).
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FORMAT_VERSION = 1;
/** OPS-320: 14 daily, 8 weekly (Sunday), 12 monthly (the 1st). */
export const KEEP_DEFAULTS = { d: 14, w: 8, m: 12 };
/** OPS-352, OPS-690 (11). */
export const MAX_AGE_HOURS = 36;
/** A run still "running" after this long has died without saying so. */
const STUCK_HOURS = 3;
const HISTORY_LINES = 90;
const FILE_NAME = /^(pp-(\d{8})T\d{6}Z-([dwm]))\.(archive\.gz\.age|json\.age|manifest\.json)$/;
const SET_NAME = /^pp-\d{8}T\d{6}Z-[dwm]$/;
const AGE_HEADER = 'age-encryption.org/v1';

export const parseName = (name) => {
  const match = FILE_NAME.exec(name);
  return match ? { set: match[1], day: match[2], tag: match[3], part: match[4] } : null;
};

/** `pp-<UTC yyyymmddThhmmssZ>-<d|w|m>`: monthly beats weekly beats daily (OPS-320). */
export function setName(date) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return `pp-${stamp}-${date.getUTCDate() === 1 ? 'm' : date.getUTCDay() === 0 ? 'w' : 'd'}`;
}

/**
 * The Mac's check of a name it was given: retention trusts the date and the class in it, so a server (broken or hostile) that offers sets from the future, or ordinary
 * days marked weekly or monthly, could otherwise push the good copies out.
 */
export function nameProblem(set, now) {
  const [, y, mo, d, h, mi, s] = /^pp-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-/.exec(set) ?? [];
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  if (Number.isNaN(date.getTime()) || setName(date) !== set) return 'the name is not one pp-backup.sh gives';
  return date.getTime() - now.getTime() > 24 * 3_600_000 ? 'the name is dated in the future' : null;
}

export function sha256(path) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  const buffer = Buffer.alloc(1 << 20);
  try {
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) hash.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

export function isEncrypted(path) {
  const fd = openSync(path, 'r');
  const buffer = Buffer.alloc(AGE_HEADER.length);
  try {
    readSync(fd, buffer);
  } finally {
    closeSync(fd);
  }
  return buffer.toString('latin1') === AGE_HEADER;
}

/** The one-line config file of mongodump and mongorestore, for a tool that runs INSIDE the container (so 127.0.0.1:27017 whatever the host maps). */
export function mongoConfig(env) {
  if (!env.PP_MONGODB_URI) throw new Error('PP_MONGODB_URI is not set');
  let from;
  try {
    from = new URL(env.PP_MONGODB_URI.replace(/^mongodb:/, 'http:'));
  } catch {
    throw new Error('PP_MONGODB_URI cannot be read');
  }
  if (from.protocol !== 'http:') throw new Error('PP_MONGODB_URI must be a mongodb:// URI');
  const user = env.PP_MONGODB_USERNAME ? encodeURIComponent(env.PP_MONGODB_USERNAME) : from.username;
  const password = env.PP_MONGODB_PASSWORD ? encodeURIComponent(env.PP_MONGODB_PASSWORD) : from.password;
  const authSource = from.searchParams.get('authSource') || decodeURIComponent(from.pathname.slice(1)) || 'admin';
  const login = user && password ? `${user}:${password}@` : '';
  const uri = `mongodb://${login}127.0.0.1:27017/?directConnection=true${login ? `&authSource=${encodeURIComponent(authSource)}` : ''}`;
  return `uri: ${JSON.stringify(uri)}\n`;
}

/**
 * Why a restore drill may not use this MongoDB, or null (OWN-D118): it must be one server on loopback, connected to directly (so that the driver does not
 * follow a replica set to another host). `published` is the output of `docker port <container> 27017/tcp`: the container must publish exactly that port,
 * on loopback only, so the server that mongorestore writes to inside the container is the one that is checked and dropped through the URI.
 */
export function localTargetProblem(uri, published) {
  let target;
  try {
    target = new URL(uri.replace(/^mongodb:/, 'http:')); // a list of several hosts does not parse
  } catch {
    return 'PP_DRILL_MONGODB_URI must name one host';
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'];
  if (target.protocol !== 'http:' || !loopback.includes(target.hostname)) return 'a drill restores into a MongoDB on this machine only, and PP_DRILL_MONGODB_URI is not on loopback';
  if (target.searchParams.get('directConnection') !== 'true' || target.searchParams.has('proxyHost')) return 'PP_DRILL_MONGODB_URI must have directConnection=true and no proxy';
  if (published === undefined) return null;
  const port = /:(\d+)$/.exec(uri.replace(/^mongodb:\/\//, '').split(/[/?]/)[0])?.[1] ?? '27017'; // URL drops a port of 80
  const lines = published.split('\n').filter(Boolean);
  if (lines.length === 0 || lines.some((line) => ![`127.0.0.1:${port}`, `[::1]:${port}`].includes(line))) return `the container does not publish its MongoDB on port ${port} of loopback alone, so it is not the server of PP_DRILL_MONGODB_URI`;
  return null;
}

/** Written last, so a set with a manifest is a whole set. Not encrypted: the Mac checks the hashes without the key; it holds counts, ids and hashes only. */
export function buildManifest({ dir, set, describe, label, createdAt }) {
  const files = readdirSync(dir).filter((name) => parseName(name)?.set === set && name.endsWith('.age')).sort()
    .map((name) => ({ name, bytes: statSync(join(dir, name)).size, sha256: sha256(join(dir, name)) }));
  return { formatVersion: FORMAT_VERSION, name: set, createdAt, label: label || null, ...describe, files };
}

export function readManifest(path) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const set = parseName(basename(path))?.set;
  if (manifest?.formatVersion !== FORMAT_VERSION || !set || manifest.name !== set || !Array.isArray(manifest.files)) throw new Error('not a backup manifest');
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(manifest.database ?? '')) throw new Error('the manifest names no database');
  if (!manifest.files.some((file) => file.name === `${set}.archive.gz.age`)) throw new Error('the manifest names no archive');
  for (const file of manifest.files) if (parseName(file.name)?.set !== set || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error('the manifest names a bad file');
  return manifest;
}

/** What is wrong with a set (empty: every file of the manifest is there, encrypted, with its size and hash). */
export function setProblems(dir, set) {
  let manifest;
  try {
    manifest = readManifest(join(dir, `${set}.manifest.json`));
  } catch (error) {
    return [error.code === 'ENOENT' ? 'no manifest' : error instanceof SyntaxError ? 'the manifest is not JSON' : error.message];
  }
  return manifest.files.flatMap(({ name, bytes, sha256: expected }) => {
    const path = join(dir, name);
    if (!existsSync(path)) return [`${name} is missing`];
    if (statSync(path).size !== bytes || sha256(path) !== expected) return [`${name} does not match the manifest`];
    return isEncrypted(path) ? [] : [`${name} is not encrypted`];
  });
}

/** Sets that have a manifest, oldest first. */
export const completeSets = (names) => [...new Set(names.map(parseName).filter((file) => file?.part === 'manifest.json').map((file) => file.set))].sort();

/**
 * OPS-320: the files to delete. Per class the newest N DAYS that have a complete set are kept with everything made on them, so extra runs on one day never push out
 * another day. A file goes only when its class is full and its day is older than the oldest day kept, so the newest good backup of a class always stays, an
 * unfinished set counts for nothing, and a name that is not a backup is never touched.
 */
export function filesToDelete(names, keep = KEEP_DEFAULTS) {
  const oldestKept = {};
  for (const tag of ['d', 'w', 'm']) {
    const days = [...new Set(completeSets(names).map((set) => parseName(`${set}.manifest.json`)).filter((file) => file.tag === tag).map((file) => file.day))].sort().reverse();
    if (days.length >= keep[tag]) oldestKept[tag] = days[keep[tag] - 1];
  }
  return names.filter((name) => {
    const file = parseName(name);
    return file !== null && oldestKept[file.tag] !== undefined && file.day < oldestKept[file.tag];
  }).sort();
}

export function keepFrom(env) {
  const read = (name, fallback) => {
    const value = env[name];
    if (value === undefined || value === '') return fallback;
    if (!/^[1-9]\d{0,3}$/.test(value)) throw new Error(`${name} must be a whole number of at least 1`);
    return Number(value);
  };
  return { d: read('PP_BACKUP_KEEP_DAILY', KEEP_DEFAULTS.d), w: read('PP_BACKUP_KEEP_WEEKLY', KEEP_DEFAULTS.w), m: read('PP_BACKUP_KEEP_MONTHLY', KEEP_DEFAULTS.m) };
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};
function writeAtomic(path, value) {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}
function appendLine(path, value, limit) {
  appendFileSync(path, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  if (lines.length > limit) {
    writeFileSync(`${path}.tmp`, `${lines.slice(-limit).join('\n')}\n`, { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }
}

/** OPS-310 (1), (8). The last good backup survives a failed run. `backup` is set as soon as a whole set is stored. */
export function writeStatus(dir, { state, startedAt, now, error = null, backup = null }) {
  const path = join(dir, 'status', 'last-run.json');
  const before = readJson(path) ?? {};
  let good = before.lastSuccess ?? null;
  if (backup) {
    const manifest = readManifest(join(dir, `${backup}.manifest.json`));
    const archive = manifest.files.find((file) => file.name === `${backup}.archive.gz.age`);
    good = { backup, at: manifest.createdAt, archive: archive.name, bytes: archive.bytes, sha256: archive.sha256 };
  }
  const status = {
    formatVersion: FORMAT_VERSION, state, startedAt, finishedAt: state === 'running' ? null : now.toISOString(), error, lastSuccess: good,
    ageSeconds: good ? Math.round((now.getTime() - Date.parse(good.at)) / 1000) : null, // at the time of writing; readers use lastSuccess.at
  };
  writeAtomic(path, status);
  if (state !== 'running') appendLine(join(dir, 'status', 'history.jsonl'), status, HISTORY_LINES);
  return status;
}

/** OPS-690 (11), OPS-352: `{ ok, detail }` for a backup folder. */
export function checkStatus(dir, now = new Date(), maxAgeHours = MAX_AGE_HOURS) {
  const bad = (detail) => ({ ok: false, detail });
  const status = readJson(join(dir, 'status', 'last-run.json'));
  if (!status) return bad('the status file is missing or unreadable');
  const hours = (iso) => (now.getTime() - Date.parse(iso)) / 3_600_000;
  if (status.state === 'failed') return bad(`the last run failed (${String(status.error)})`);
  if (status.state !== 'success' && !(status.state === 'running' && hours(status.startedAt) < STUCK_HOURS)) return bad(`the last run is "${String(status.state)}" and did not finish`);
  const good = status.lastSuccess;
  if (!good || !SET_NAME.test(good.backup ?? '')) return bad('there is no successful backup');
  const age = hours(good.at);
  if (!(age >= -1 && age <= maxAgeHours)) return bad(`the last good backup is ${Math.round(age)} h old, limit ${maxAgeHours} h`);
  const problems = setProblems(dir, good.backup);
  if (problems.length > 0) return bad(problems.join('; '));
  const loose = readdirSync(dir).filter((name) => parseName(name)?.set === good.backup && (statSync(join(dir, name)).mode & 0o777) !== 0o600);
  if (loose.length > 0) return bad(`${loose.join(', ')} is not mode 600`);
  return { ok: true, detail: `${good.backup}, ${Math.max(0, Math.round(age))} h old, ${good.bytes} bytes, encrypted, mode 600, hash as in the manifest` };
}

// ---- the Mac's report to the server (R3-BACKUPCHECK, OWN-D149) ---------------------------------------------------------------
/** What the Mac may say about its copies: all matched their manifests; at least one failed its check and was quarantined; the pull did not complete. */
export const MAC_REPORT_RESULTS = ['ok', 'quarantined', 'pull_failed'];
export const MAC_REPORT_FILE = 'mac-copy.json';
/** The report is about 150 bytes; anything larger is not one. */
export const MAC_REPORT_MAX_BYTES = 1024;
/** Silence for longer than this is a warning (a laptop may be off for a weekend, not for longer). */
export const MAC_SILENT_DAYS = 3;
/** A report dated further in the future than this is not believed. */
export const MAC_CLOCK_TOLERANCE_MINUTES = 5;
const HISTORY_MAX_BYTES = 1 << 20;
const REPORT_MEMBERS = ['at', 'formatVersion', 'newestSet', 'result', 'sets'];
const REPORT_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;

/**
 * The report the Mac writes after every pull: five members and nothing else. No error text, path, host or user name, hash or key material: the server shows it
 * to the owner, and it must not tell a reader of the server anything about the Mac. `newestSet` and `sets` count the whole sets that are in the folder after the
 * check of every set, so each of them matched its manifest.
 */
export function macReport(dir, result, now) {
  if (!MAC_REPORT_RESULTS.includes(result)) throw new Error('the result is not one of ok, quarantined, pull_failed');
  const sets = completeSets(readdirSync(dir));
  return { formatVersion: FORMAT_VERSION, at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), result, newestSet: sets.at(-1) ?? null, sets: sets.length };
}

/** A small regular file as text; `null` when there is none; `undefined` when it is a link, not a file, too large or unreadable. Never follows a link, never waits on a pipe. */
function readSmall(path, maxBytes) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return error.code === 'ENOENT' ? null : undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return undefined;
    const buffer = Buffer.alloc(maxBytes + 1);
    const length = readSync(fd, buffer, 0, maxBytes + 1, 0);
    return length > maxBytes ? undefined : buffer.toString('utf8', 0, length);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** Did this server make the set? It is in the backup folder, or the status files name it as a good backup (the last 90 runs). The name has the set pattern already. */
function madeHere(dir, set, lastRun) {
  if (lastRun?.lastSuccess?.backup === set) return true;
  try {
    if (lstatSync(join(dir, `${set}.manifest.json`)).isFile()) return true;
  } catch { /* not in the folder */ }
  return (readSmall(join(dir, 'status', 'history.jsonl'), HISTORY_MAX_BYTES) ?? '').split('\n').some((line) => {
    try {
      return JSON.parse(line)?.lastSuccess?.backup === set;
    } catch {
      return false;
    }
  });
}

/**
 * The server's reading of the Mac's report, which is input from another machine and is never trusted: a size limit, exactly the five members, the set-name pattern,
 * no time in the future, and a newest set that this server made. Whatever fails reads as `unreadable`, never as good. The same rules as
 * apps/api/src/services/backup-status.ts (a test compares the two). `dir` is the backup folder.
 */
export function macCopyState(dir, now = new Date()) {
  const none = { checkedAt: null, newestSet: null, sets: null, holdsNewest: null, silentDays: null };
  const text = existsSync(join(dir, 'status', 'last-run.json')) ? readSmall(join(dir, 'status', MAC_REPORT_FILE), MAC_REPORT_MAX_BYTES) : null; // no backups here: no copy to report on
  if (text === null) return { state: 'never', ...none };
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    report = null;
  }
  const unreadable = { state: 'unreadable', ...none };
  if (typeof report !== 'object' || report === null || Array.isArray(report) || Object.keys(report).sort().join() !== REPORT_MEMBERS.join()) return unreadable;
  const { formatVersion, at, result, newestSet, sets } = report;
  if (formatVersion !== FORMAT_VERSION || typeof at !== 'string' || !REPORT_TIME.test(at) || Number.isNaN(Date.parse(at)) || !MAC_REPORT_RESULTS.includes(result)) return unreadable;
  if (!Number.isInteger(sets) || sets < 0 || sets > 10_000 || (newestSet === null) !== (sets === 0) || (newestSet !== null && (typeof newestSet !== 'string' || !SET_NAME.test(newestSet)))) return unreadable;
  const age = now.getTime() - Date.parse(at);
  if (age < -MAC_CLOCK_TOLERANCE_MINUTES * 60_000) return unreadable;
  const said = { checkedAt: new Date(at).toISOString(), silentDays: Math.max(0, Math.floor(age / 86_400_000)) };
  if (age > MAC_SILENT_DAYS * 86_400_000) return { state: 'stale', ...none, ...said };
  const lastRun = readJson(join(dir, 'status', 'last-run.json'));
  if (newestSet !== null && !madeHere(dir, newestSet, lastRun)) return unreadable;
  const newestHere = lastRun?.lastSuccess?.backup;
  return { state: result, ...said, newestSet, sets, holdsNewest: typeof newestHere === 'string' && SET_NAME.test(newestHere) ? newestHere === newestSet : null };
}

/** `{ level, detail }` for verify-prod.sh: only a quarantined copy fails; silence and a pull that broke off are warnings, because a laptop may be off. */
export function checkMacCopy(dir, now = new Date()) {
  const copy = macCopyState(dir, now);
  switch (copy.state) {
    case 'ok': return { level: 'pass', detail: `the Mac checked its copies at ${copy.checkedAt}: ${copy.sets} backups, each as in its manifest, newest ${copy.newestSet ?? 'none'}${copy.holdsNewest === false ? ' (not yet the newest of this server)' : ''}; this is the Mac's statement, not a proof` };
    case 'quarantined': return { level: 'fail', detail: `a copy on the Mac failed its check and was moved to quarantine (reported at ${copy.checkedAt}); the Mac's log says which` };
    case 'pull_failed': return { level: 'warn', detail: `the last pull on the Mac did not complete (reported at ${copy.checkedAt}); the Mac's log says why` };
    case 'stale': return { level: 'warn', detail: `the Mac has not reported for ${copy.silentDays} days (limit ${MAC_SILENT_DAYS}); it may be off` };
    case 'never': return { level: 'warn', detail: 'the Mac has not reported yet; run mac-setup.sh on the Mac again so that its pull reports' };
    default: return { level: 'warn', detail: "the Mac's report cannot be read" };
  }
}

function main([command, ...args], env) {
  const out = (text) => process.stdout.write(`${text}\n`);
  const now = new Date();
  switch (command) {
    case 'mongo-config': return void process.stdout.write(mongoConfig(env));
    case 'local-target': { // [output of docker port]
      const problem = localTargetProblem(env.PP_MONGODB_URI ?? '', args[0]);
      if (problem) throw new Error(problem);
      return undefined;
    }
    case 'set-name': return out(setName(now));
    case 'manifest': { // <dir> <set> <describe.json> <started at> <label>
      const [dir, set, describe, createdAt, label] = args;
      const path = join(dir, `${set}.manifest.json`);
      writeFileSync(path, `${JSON.stringify(buildManifest({ dir, set, describe: JSON.parse(readFileSync(describe, 'utf8')), label, createdAt }), null, 2)}\n`, { mode: 0o600 });
      return void readManifest(path);
    }
    case 'field': return out(String(readManifest(args[0])[args[1]] ?? '')); // <manifest> <name>
    case 'sets': return completeSets(readdirSync(args[0])).forEach(out); // <dir>
    case 'check-set': { // <dir> <set>
      const problems = setProblems(args[0], args[1]);
      if (problems.length > 0) throw new Error(problems.join('; '));
      return undefined;
    }
    case 'check-pulled': { // <dir> <set>
      const problems = [nameProblem(args[1], now), ...setProblems(args[0], args[1])].filter(Boolean);
      if (problems.length > 0) throw new Error(problems.join('; '));
      return undefined;
    }
    case 'prune': { // <dir>
      const files = filesToDelete(readdirSync(args[0]), keepFrom(env));
      for (const name of files) unlinkSync(join(args[0], name));
      return out(`${files.length} files deleted by retention`);
    }
    case 'status': { // <dir> <state> <started at> <backup or ''> <error or ''>
      const [dir, state, startedAt, backup, error] = args;
      writeStatus(dir, { state, startedAt, now, backup: backup || null, error: error || null });
      return undefined;
    }
    case 'check-status': { // <dir>
      const result = checkStatus(args[0], now);
      out(result.detail);
      process.exitCode = result.ok ? 0 : 1;
      return undefined;
    }
    case 'pull-status': { // <dir> <result> <error or ''>: the Mac's own status
      const newest = completeSets(readdirSync(args[0])).at(-1) ?? null;
      return writeAtomic(join(args[0], 'status', 'pull.json'), { formatVersion: FORMAT_VERSION, at: now.toISOString(), result: args[1], error: args[2] || null, newestBackup: newest, sets: completeSets(readdirSync(args[0])).length });
    }
    case 'mac-report': { // <dir> <result>: writes status/mac-copy.json on the Mac, the file that mac-pull.sh then sends to the server
      return writeAtomic(join(args[0], 'status', MAC_REPORT_FILE), macReport(args[0], args[1], now));
    }
    case 'check-mac-copy': { // <dir>: on the server. Exit 0 pass, 1 fail, 3 warning
      const result = checkMacCopy(args[0], now);
      out(result.detail);
      process.exitCode = { pass: 0, fail: 1, warn: 3 }[result.level];
      return undefined;
    }
    case 'server-state': { // <dir>: what the server said about its own last run, as pulled; fails when it is not a fresh success
      const status = readJson(join(args[0], 'status', 'last-run.json'));
      const age = status?.lastSuccess ? (now.getTime() - Date.parse(status.lastSuccess.at)) / 3_600_000 : Number.NaN;
      if (status?.state === 'failed') throw new Error(`the last backup on the server failed (${String(status.error)})`);
      if (!(age <= MAX_AGE_HOURS)) throw new Error(Number.isNaN(age) ? 'the server reports no good backup' : `the newest backup on the server is ${Math.round(age)} h old, limit ${MAX_AGE_HOURS} h`);
      return undefined;
    }
    case 'drill-record': { // <dir> <backup> <result> <minutes> <where> <summary> <what became of the scratch copy>
      const [dir, backup, result, minutes, where, summary, scratch] = args;
      return appendLine(join(dir, 'status', 'drills.jsonl'), { at: now.toISOString(), backup, result, elapsedMinutes: Number(minutes), where, summary, scratch }, 500);
    }
    default: throw new Error('unknown command');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (error) {
    // file system errors carry a path, never a secret; mongo-config's own messages name the variable only
    process.stderr.write(`backup-lib: ${error instanceof Error ? error.message : 'error'}\n`);
    process.exitCode = 1;
  }
}
