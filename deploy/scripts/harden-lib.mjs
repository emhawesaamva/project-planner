// harden-mongo.sh (R4-SECURITY, OWN-D158): the part that reads `docker inspect` and says how the container is made again.
//
// The MongoDB container of the deployment was made by hand, once, and its definition is in no file (OWN-D3). So the only
// true description of it is what Docker says about it. `planOf` turns that description into the arguments of one
// `docker run`: everything the old container had that is not the image's own default is carried over (image, command,
// environment, volumes and binds, published ports, network, restart policy, log settings, limits), and with `harden` the
// options of OPS-203..207 are added. Whatever the old container has that this file does not know how to carry over is a
// PROBLEM, and with a problem nothing is made: a container is never made again as something less than it was.
//
// Pure functions, and a small command line for the shell script. Values of the environment are never printed: the plan
// names the variables, and their values go to a 0600 file that `docker run --env-file` reads.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * What the image's entrypoint needs while it is still root, established by running the stock image with every
 * capability dropped and adding back one at a time (2026-12-28, mongo 7.0): it makes the files of the data folder the
 * `mongodb` user's (`chown`, for which it must be able to enter folders only that user may read) and then becomes that
 * user with `gosu`. `mongod` itself runs as `mongodb` and holds no capability at all.
 */
export const ENTRYPOINT_CAPABILITIES = ['CHOWN', 'DAC_OVERRIDE', 'SETGID', 'SETUID'];
/** The one place outside the volumes that is written: the socket file of mongod, and the temporary files of the tools run with `docker exec`. */
export const TMPFS_MOUNT = '/tmp:rw,noexec,nosuid,nodev,size=64m';
/** OPS-203's limit for the database. */
export const DEFAULT_MEMORY = '2g';
export const DEFAULT_PIDS = 1024;
export const DEFAULT_RESTART = 'unless-stopped';
/** The collections MongoDB itself deletes from (TTL indexes, packages/schema/src/indexes.ts), also while the API is stopped. */
export const EXPIRING_COLLECTIONS = ['idempotencyKeys', 'sessions'];

const LOOPBACK = new Set(['127.0.0.1', '::1']);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isRoot = (user) => user === undefined || user === null || user === '' || user === '0' || user === 'root' || /^0:/.test(user) || /^root:/.test(user);
const hasNoNewPrivileges = (options) => (options ?? []).some((option) => /^no-new-privileges(?:[:=]true)?$/.test(option));

const GIB = 1024 ** 3;
const UNITS = { '': 1, b: 1, k: 1024, m: 1024 ** 2, g: GIB };
/** A docker size (`2g`, `768m`, plain bytes) in bytes. */
const bytesOf = (size) => { const [, number, unit] = /^(\d+)([bkmg]?)$/i.exec(String(size)) ?? []; return number === undefined ? Number.NaN : Number(number) * UNITS[unit.toLowerCase()]; };
/** What the command says of the WiredTiger cache, in bytes; null when it says nothing (mongod then reads the container's own limit). */
function cacheBytesOf(command) {
  const words = command ?? [];
  const at = words.findIndex((word) => word === '--wiredTigerCacheSizeGB' || word.startsWith('--wiredTigerCacheSizeGB='));
  if (at < 0) return null;
  const value = Number(words[at].includes('=') ? words[at].split('=')[1] : words[at + 1]);
  return Number.isFinite(value) ? value * GIB : null;
}
/** The restart policy as `docker update --restart` takes it. */
export function restartPolicyOf(inspect) {
  const policy = inspect?.HostConfig?.RestartPolicy ?? {};
  if (!policy.Name) return 'no';
  return policy.Name === 'on-failure' && policy.MaximumRetryCount ? `on-failure:${policy.MaximumRetryCount}` : policy.Name;
}

const HIDDEN = '(hidden)';
/** The words of a command that are shown (OWN-D167): the programs, and the mongod options that hold no secret, with their value. Any other word may be a password. */
const PROGRAMS = new Set(['mongod', 'docker-entrypoint.sh', '/usr/local/bin/docker-entrypoint.sh', 'sh', 'bash', '/bin/sh', '/bin/bash']);
const PLAIN_OPTIONS = new Set(['--replSet', '--keyFile', '--bind_ip', '--port', '--dbpath', '--wiredTigerCacheSizeGB', '--oplogSize', '--config', '-f', '--logpath', '--auth', '--bind_ip_all', '--quiet']);
const PLAIN_VALUE = /^(?!-)(?!.*:\/\/)[A-Za-z0-9_%+:,./-]+$/;
/** A command with everything hidden that is not known to be harmless. A name is shown, so the reader sees that something is there. */
export function shownCommand(words) {
  return (words ?? []).map(String).map((word, at, all) => {
    const [, name, value] = /^(--?[A-Za-z][A-Za-z0-9_-]*)(?:=([^]*))?$/.exec(word) ?? [];
    if (name !== undefined) {
      if (value !== undefined) return `${name}=${PLAIN_OPTIONS.has(name) && PLAIN_VALUE.test(value) ? value : HIDDEN}`;
      return name.startsWith('--') || name.length === 2 ? name : HIDDEN; // `-psecret` is an option with its value
    }
    return PROGRAMS.has(word) || (PLAIN_OPTIONS.has(all[at - 1]) && PLAIN_VALUE.test(word)) ? word : HIDDEN;
  });
}
const hideValues = (record) => Object.fromEntries(Object.keys(record).map((name) => [name, HIDDEN]));

/** `docker inspect` as it may be shown on a terminal: without the value of an environment variable, a label or a driver option, and without the words of the command and the health check that may be a password. */
export function redact(inspect) {
  const copy = JSON.parse(JSON.stringify(inspect));
  const { Config: config, HostConfig: host, State: state } = copy ?? {};
  if (Array.isArray(config?.Env)) config.Env = config.Env.map((entry) => `${String(entry).split('=')[0]}=${HIDDEN}`);
  // `Args` repeats the command, and the entrypoint's own arguments
  for (const [holder, member] of [[config, 'Cmd'], [config, 'Entrypoint'], [copy, 'Args']]) if (Array.isArray(holder?.[member])) holder[member] = shownCommand(holder[member]);
  if (Array.isArray(config?.Healthcheck?.Test)) config.Healthcheck.Test = config.Healthcheck.Test.map((word, at) => (at === 0 && ['NONE', 'CMD', 'CMD-SHELL'].includes(word) ? word : HIDDEN));
  if (Array.isArray(state?.Health?.Log)) for (const entry of state.Health.Log) if (entry?.Output) entry.Output = HIDDEN;
  if (state?.Error) state.Error = HIDDEN; // a start that failed names the command
  if (config?.Labels) config.Labels = hideValues(config.Labels);
  if (host?.LogConfig?.Config) host.LogConfig.Config = hideValues(host.LogConfig.Config);
  for (const mount of host?.Mounts ?? []) if (mount?.VolumeOptions?.DriverConfig?.Options) mount.VolumeOptions.DriverConfig.Options = hideValues(mount.VolumeOptions.DriverConfig.Options);
  return copy;
}

/** What of HostConfig must be at its default, because this file does not carry it over. */
function unsupported(host, config) {
  const out = [];
  const flag = (bad, text) => { if (bad) out.push(text); };
  flag(host.Privileged === true, 'it is privileged');
  flag(host.AutoRemove === true, 'it was started with --rm: stopping it would remove it');
  flag(host.PublishAllPorts === true, 'it publishes every port (-P)');
  flag(!['', 'private', 'shareable', undefined, null].includes(host.IpcMode), `IpcMode is ${host.IpcMode}`);
  flag(![undefined, null, ''].includes(host.PidMode), `PidMode is ${host.PidMode}`);
  flag(![undefined, null, ''].includes(host.UTSMode), `UTSMode is ${host.UTSMode}`);
  flag(![undefined, null, ''].includes(host.UsernsMode), `UsernsMode is ${host.UsernsMode}`);
  flag(![undefined, null, '', 'private', 'host'].includes(host.CgroupnsMode), `CgroupnsMode is ${host.CgroupnsMode}`);
  flag(![undefined, null, ''].includes(host.CgroupParent), 'it has a cgroup parent');
  flag(![undefined, null, 0].includes(host.OomScoreAdj), 'it has an OOM score adjustment');
  for (const [name, text] of [['Devices', 'devices'], ['DeviceCgroupRules', 'device cgroup rules'], ['VolumesFrom', 'volumes from another container'], ['Links', 'links'], ['Dns', 'DNS servers'], ['DnsSearch', 'DNS search domains'], ['DnsOptions', 'DNS options'], ['GroupAdd', 'additional groups'], ['DeviceRequests', 'device requests']]) {
    flag(Array.isArray(host[name]) && host[name].length > 0, `it has ${text}`);
  }
  for (const [name, text] of [['CpuQuota', 'a CPU quota'], ['CpuPeriod', 'a CPU period'], ['CpusetCpus', 'a CPU set'], ['CpusetMems', 'a memory node set'], ['BlkioWeight', 'a block I/O weight'], ['OomKillDisable', 'the OOM killer switched off'], ['VolumeDriver', 'a volume driver']]) flag(Boolean(host[name]), `it has ${text}`);
  flag(![undefined, null, '', 'runc'].includes(host.Runtime), `its runtime is ${host.Runtime}`);
  flag(![undefined, null, -1].includes(host.MemorySwappiness), 'it has a swappiness of its own');
  flag(Boolean(config.Domainname), 'it has a domain name');
  flag((host.Mounts ?? []).some((mount) => mount.VolumeOptions?.Subpath || mount.BindOptions?.Propagation), 'it has a mount with options of its own');
  flag(host.Sysctls && Object.keys(host.Sysctls).length > 0, 'it has sysctls');
  flag(host.StorageOpt && Object.keys(host.StorageOpt).length > 0, 'it has storage options');
  flag(String(host.NetworkMode ?? '').startsWith('container:'), 'it shares the network of another container');
  const labels = config.Labels ?? {};
  flag(Object.keys(labels).some((label) => label.startsWith('com.docker.compose.')), 'it is managed by docker compose (change its compose file instead)');
  flag(Array.isArray(config.Entrypoint) && config.Entrypoint.length > 1, 'its entrypoint has arguments of its own');
  return out;
}

function healthArgs(health, problems) {
  if (!health || !Array.isArray(health.Test) || health.Test.length === 0) return [];
  const [kind, ...rest] = health.Test;
  if (kind === 'NONE') return ['--no-healthcheck'];
  const quote = (word) => `'${String(word).replaceAll("'", `'\\''`)}'`;
  const command = kind === 'CMD-SHELL' ? rest.join(' ') : kind === 'CMD' ? rest.map(quote).join(' ') : null;
  if (command === null) { problems.push(`its health check is of a kind this script does not know (${kind})`); return []; }
  const seconds = (nanos) => `${Math.round(nanos / 1e6)}ms`;
  const out = ['--health-cmd', command];
  if (health.Interval) out.push('--health-interval', seconds(health.Interval));
  if (health.Timeout) out.push('--health-timeout', seconds(health.Timeout));
  if (health.StartPeriod) out.push('--health-start-period', seconds(health.StartPeriod));
  if (health.Retries) out.push('--health-retries', String(health.Retries));
  return out;
}

/**
 * The `docker run` of a container that is `inspect` again, hardened or not.
 * @param inspect the object `docker inspect <container>` prints for it
 * @param image the object `docker image inspect <its image>` prints: what is the image's own and need not be said again
 * @param options `{ name, harden, memory?, pids?, image? }`: `image`, the `docker image inspect` of another image, makes the container on
 *          that image instead (an upgrade): what the old container took from its own image is left for the new image to say
 * @returns `{ problems, args, env, added }`: `args` are the arguments after `docker run` (the env file is not among them), `env`
 *          the `NAME=value` lines of the env file, `added` what hardening adds, in words, `commandAt` where in `args` the container's own command begins
 */
export function planOf(inspect, image, options) {
  const problems = [];
  const added = [];
  const config = inspect?.Config ?? {};
  const host = inspect?.HostConfig ?? {};
  const base = image?.Config ?? {};
  if (!inspect?.Id || !inspect?.Image) return { problems: ['this is no `docker inspect` of a container'], args: [], env: [], added, commandAt: 0 };
  problems.push(...unsupported(host, config).map((text) => `not carried over: ${text}`));

  const args = ['-d', '--name', options.name];
  // the environment: only what the image does not already say
  const imageEnv = new Set(base.Env ?? []);
  const env = (config.Env ?? []).filter((entry) => !imageEnv.has(entry));
  for (const entry of env) if (/[\r\n]/.test(entry)) problems.push(`the value of ${entry.split('=')[0]} has a line break, which an env file cannot hold`);

  if (config.User) args.push('--user', config.User);
  if (config.WorkingDir && config.WorkingDir !== (base.WorkingDir ?? '')) args.push('--workdir', config.WorkingDir);
  // the host name is kept even when it was Docker's own (the first 12 characters of the old id): a replica set started with
  // `rs.initiate()` and no member list names its one member by that host name, and would not find itself under a new one
  if (config.Hostname && (host.NetworkMode ?? '') !== 'host') args.push('--hostname', config.Hostname);
  if (config.StopSignal && config.StopSignal !== (base.StopSignal ?? '')) args.push('--stop-signal', config.StopSignal);
  if (typeof config.StopTimeout === 'number') args.push('--stop-timeout', String(config.StopTimeout));
  for (const [label, value] of Object.entries(config.Labels ?? {})) if ((base.Labels ?? {})[label] !== value) args.push('--label', `${label}=${value}`);
  if (!same(config.Healthcheck, base.Healthcheck)) args.push(...healthArgs(config.Healthcheck, problems));
  if (host.Init === true) args.push('--init');

  // ports: only loopback is made again
  for (const [port, bindings] of Object.entries(host.PortBindings ?? {})) {
    for (const binding of bindings ?? []) {
      if (!LOOPBACK.has(binding.HostIp)) problems.push(`port ${port} is published on ${binding.HostIp || 'every address'}, not on loopback: publish it on 127.0.0.1 first`);
      else args.push('-p', `${binding.HostIp.includes(':') ? `[${binding.HostIp}]` : binding.HostIp}:${binding.HostPort ?? ''}:${port}`);
    }
  }
  const networks = Object.keys(inspect.NetworkSettings?.Networks ?? {});
  if (networks.length > 1) problems.push(`it is on ${networks.length} networks; this script makes one`);
  if (Object.values(inspect.NetworkSettings?.Networks ?? {}).some((network) => network?.IPAMConfig?.IPv4Address || network?.IPAMConfig?.IPv6Address)) problems.push('not carried over: it has a fixed address on its network');
  const mode = host.NetworkMode ?? 'default';
  if (!['default', 'bridge', ''].includes(mode) && !mode.startsWith('container:')) args.push('--network', mode);

  // volumes and binds. What was given with -v is passed on word for word (`HostConfig.Binds`), what was given with --mount as it
  // was meant (`HostConfig.Mounts`); a volume that has no name of its own (the image declares /data/configdb) is mounted by the
  // name Docker gave it, so the new container has the same data and not a fresh volume.
  const taken = new Set();
  const plain = (text) => typeof text === 'string' && text !== '' && !/[,\r\n]/.test(text);
  for (const bind of host.Binds ?? []) {
    const parts = String(bind).split(':');
    if (parts.length < 2 || /[\r\n]/.test(bind)) { problems.push('a bind this script cannot pass on'); continue; }
    taken.add(parts[1]);
    args.push('-v', bind);
  }
  for (const mount of host.Mounts ?? []) {
    taken.add(mount.Target);
    if (!['volume', 'bind'].includes(mount.Type) || !plain(mount.Source) || !plain(mount.Target)) { problems.push(`not carried over: a mount of type ${mount.Type} at ${mount.Target}`); continue; }
    args.push('--mount', `type=${mount.Type},src=${mount.Source},dst=${mount.Target}${mount.ReadOnly ? ',readonly' : ''}`);
  }
  for (const mount of inspect.Mounts ?? []) {
    if (taken.has(mount.Destination)) continue;
    taken.add(mount.Destination);
    if (mount.Type !== 'volume' || !plain(mount.Name) || !plain(mount.Destination)) { problems.push(`not carried over: a mount of type ${mount.Type} at ${mount.Destination}`); continue; }
    args.push('--mount', `type=volume,src=${mount.Name},dst=${mount.Destination}${mount.RW === false ? ',readonly' : ''}`);
  }
  for (const [path, flags] of Object.entries(host.Tmpfs ?? {})) { taken.add(path); args.push('--tmpfs', flags ? `${path}:${flags}` : path); }

  const log = host.LogConfig ?? {};
  if (log.Type) args.push('--log-driver', log.Type);
  for (const [name, value] of Object.entries(log.Config ?? {})) args.push('--log-opt', `${name}=${value}`);
  for (const limit of host.Ulimits ?? []) args.push('--ulimit', `${limit.Name}=${limit.Soft}:${limit.Hard}`);
  for (const entry of host.ExtraHosts ?? []) args.push('--add-host', entry);
  if (host.ShmSize && host.ShmSize !== 67108864) args.push('--shm-size', String(host.ShmSize));
  if (host.NanoCpus) args.push('--cpus', String(host.NanoCpus / 1e9));
  if (host.CpuShares) args.push('--cpu-shares', String(host.CpuShares));
  if (host.MemoryReservation) args.push('--memory-reservation', String(host.MemoryReservation));

  // what hardening changes: the security options, the capabilities, the root file system, the limits and the restart policy
  const securityOpt = [...(host.SecurityOpt ?? [])];
  let capAdd = [...(host.CapAdd ?? [])];
  let capDrop = [...(host.CapDrop ?? [])];
  let readOnly = host.ReadonlyRootfs === true;
  let memory = host.Memory > 0 ? String(host.Memory) : null;
  let memorySwap = host.Memory > 0 && host.MemorySwap ? String(host.MemorySwap) : null;
  let pids = host.PidsLimit > 0 ? String(host.PidsLimit) : null;
  let restart = restartPolicyOf(inspect) === 'no' ? null : restartPolicyOf(inspect);
  if (options.harden) {
    if (!hasNoNewPrivileges(securityOpt)) { securityOpt.push('no-new-privileges'); added.push('no-new-privileges: no process in it can gain a privilege it was not started with'); }
    const wanted = isRoot(config.User) ? ENTRYPOINT_CAPABILITIES : [];
    if (!same(capDrop.map((cap) => cap.toUpperCase()), ['ALL']) || !same([...capAdd].sort(), [...wanted].sort())) {
      capDrop = ['ALL'];
      capAdd = [...wanted];
      added.push(wanted.length > 0 ? `every capability dropped but ${wanted.join(', ')}, which the entrypoint needs to hand the data folder to the mongodb user and become it; mongod itself holds none` : 'every capability dropped (it does not start as root)');
    }
    if (!readOnly) { readOnly = true; added.push('a read-only root file system'); }
    if (!taken.has('/tmp')) { args.push('--tmpfs', TMPFS_MOUNT); added.push(`a tmpfs at /tmp (${TMPFS_MOUNT.split(':')[1]})`); }
    if (memory === null) { memory = options.memory ?? DEFAULT_MEMORY; memorySwap = memory; added.push(`a memory limit of ${memory}, with no swap beyond it`); }
    if (pids === null) { pids = String(options.pids ?? DEFAULT_PIDS); added.push(`a limit of ${pids} processes and threads`); }
    if (restart === null) { restart = DEFAULT_RESTART; added.push(`the restart policy ${DEFAULT_RESTART}`); }
  }
  if (options.harden) {
    // OPS-207: the cache lies below the limit; mongod needs memory beside it, and a limit it cannot keep to is a kill, not a slowdown
    const cache = cacheBytesOf(config.Cmd);
    if (cache !== null && cache > bytesOf(memory) * 0.75) problems.push(`its command asks for a cache of ${cache / GIB} GB, more than three quarters of the memory limit (${memory}): set PM_MONGO_MEMORY higher`);
  }
  for (const option of securityOpt) args.push('--security-opt', option);
  for (const cap of capDrop) args.push('--cap-drop', cap);
  for (const cap of capAdd) args.push('--cap-add', cap);
  if (readOnly) args.push('--read-only');
  if (memory !== null) args.push('--memory', memory);
  if (memorySwap !== null) args.push('--memory-swap', memorySwap);
  if (pids !== null) args.push('--pids-limit', pids);
  if (restart !== null) args.push('--restart', restart);

  // the entrypoint, the image (by its id: exactly the one that ran) and the command
  if (Array.isArray(config.Entrypoint) && !same(config.Entrypoint, base.Entrypoint)) args.push('--entrypoint', config.Entrypoint[0] ?? '');
  if (options.image && !options.image.Id) problems.push('the new image has no id: this is no `docker image inspect`');
  args.push(options.image?.Id ?? inspect.Image);
  const commandAt = args.length;
  if (Array.isArray(config.Cmd) && !same(config.Cmd, base.Cmd)) args.push(...config.Cmd);
  return { problems, args, env, added, commandAt };
}

/** The state of the options this script is about, as `docker inspect` shows them: for the report and for verify-prod.sh. */
export function hardeningOf(inspect) {
  const host = inspect?.HostConfig ?? {};
  const missing = [];
  if (!hasNoNewPrivileges(host.SecurityOpt)) missing.push('no-new-privileges');
  if (!same((host.CapDrop ?? []).map((cap) => String(cap).toUpperCase()), ['ALL'])) missing.push('cap-drop ALL');
  if (host.ReadonlyRootfs !== true) missing.push('read-only root file system');
  if (!(host.Memory > 0)) missing.push('memory limit');
  if (!(host.PidsLimit > 0)) missing.push('pids limit');
  if (!host.RestartPolicy?.Name || host.RestartPolicy.Name === 'no') missing.push('restart policy');
  const extra = (host.CapAdd ?? []).map((cap) => String(cap).toUpperCase().replace(/^CAP_/, '')).filter((cap) => !ENTRYPOINT_CAPABILITIES.includes(cap));
  if (extra.length > 0) missing.push(`capabilities beyond the entrypoint's: ${extra.join(', ')}`);
  if (host.Privileged === true) missing.push('not privileged');
  return { hardened: missing.length === 0, missing, capAdd: host.CapAdd ?? [] };
}

const shown = (word) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${String(word).replaceAll("'", `'\\''`)}'`);
/** The command as a line to read, not to paste: the env file is named, never its content, and what may hold a password is hidden (OWN-D167). */
export function commandLine(plan, envFile) {
  const options = plan.args.slice(0, plan.commandAt).map((word, at, all) => {
    if (['--health-cmd', '--entrypoint'].includes(all[at - 1])) return shownCommand([word])[0];
    return ['--label', '--log-opt'].includes(all[at - 1]) ? `${word.split('=')[0]}=${HIDDEN}` : word;
  });
  return ['docker', 'run', ...(envFile ? ['--env-file', envFile] : []), ...options, ...shownCommand(plan.args.slice(plan.commandAt))].map(shown).join(' ');
}

/** Whether two `pp backup:describe` answers describe the same data. Fewer documents in a collection that expires by itself is the same data; more is not. */
export function sameData(before, after) {
  const differences = [];
  for (const member of ['database', 'schemaVersion', 'latestAuditLogId']) if (!same(before?.[member], after?.[member])) differences.push(`${member}: ${JSON.stringify(before?.[member])} before, ${JSON.stringify(after?.[member])} after`);
  if (!same(before?.migrations, after?.migrations)) differences.push('the applied migrations differ');
  const names = new Set([...Object.keys(before?.counts ?? {}), ...Object.keys(after?.counts ?? {})]);
  if (names.size === 0) differences.push('no counts were read');
  const expired = (name) => EXPIRING_COLLECTIONS.includes(name) && Number.isInteger(before?.counts?.[name]) && Number.isInteger(after?.counts?.[name]) && after.counts[name] < before.counts[name];
  for (const name of [...names].sort()) if (before?.counts?.[name] !== after?.counts?.[name] && !expired(name)) differences.push(`${name}: ${before?.counts?.[name] ?? 'none'} before, ${after?.counts?.[name] ?? 'none'} after`);
  return differences;
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const first = (value) => (Array.isArray(value) ? value[0] : value);

function main(argv) {
  const [command, ...rest] = argv;
  const option = (name, otherwise) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : otherwise; };
  switch (command) {
    case 'redact': // <inspect.json>
      process.stdout.write(`${JSON.stringify(redact(first(readJson(rest[0]))), null, 2)}\n`);
      return 0;
    case 'plan': // <inspect.json> <image.json> --name N [--harden] [--memory M] [--pids P] [--image <new image.json>] [--variables F]
    case 'run': {
      const plan = planOf(first(readJson(rest[0])), first(readJson(rest[1])), { name: option('--name'), harden: rest.includes('--harden'), memory: option('--memory'), pids: option('--pids'), image: option('--image') ? first(readJson(option('--image'))) : undefined });
      if (plan.problems.length > 0) {
        for (const problem of plan.problems) process.stderr.write(`refused: ${problem}\n`);
        return 3;
      }
      const envFile = option('--variables');
      if (command === 'plan') {
        process.stdout.write(`${commandLine(plan, envFile ?? '<a 0600 file with the old container\'s variables>')}\n`);
        process.stdout.write(`environment variables carried over (values not shown): ${plan.env.map((entry) => entry.split('=')[0]).join(', ') || 'none'}\n`);
        for (const line of plan.added) process.stdout.write(`adds: ${line}\n`);
        if (rest.includes('--harden') && plan.added.length === 0) process.stdout.write('adds: nothing; the container already has every option\n');
        if (option('--image')) process.stdout.write(`image: ${first(readJson(rest[1])).Id} is replaced by ${first(readJson(option('--image'))).Id}\n`);
        return 0;
      }
      if (!envFile) { process.stderr.write('run needs --variables\n'); return 2; }
      writeFileSync(envFile, plan.env.map((entry) => `${entry}\n`).join(''), { mode: 0o600 });
      const made = spawnSync('docker', ['run', '--env-file', envFile, ...plan.args], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
      return made.status === 0 ? 0 : 1;
    }
    case 'hardening': { // <inspect.json>: exit 0 when every option is there
      const state = hardeningOf(first(readJson(rest[0])));
      process.stdout.write(state.hardened ? `no-new-privileges, every capability dropped${state.capAdd.length > 0 ? ` but ${state.capAdd.join(', ')}` : ''}, read-only root, memory and pids limits, restart policy\n` : `missing: ${state.missing.join('; ')}\n`);
      return state.hardened ? 0 : 1;
    }
    case 'same-data': { // <before.json> <after.json>
      const differences = sameData(readJson(rest[0]), readJson(rest[1]));
      for (const difference of differences) process.stdout.write(`${difference}\n`);
      if (differences.length === 0) {
        const [earlier, counts] = [readJson(rest[0]).counts, readJson(rest[1]).counts];
        const total = `${Object.keys(counts).length} collections, ${Object.values(counts).reduce((sum, count) => sum + count, 0)} documents`;
        const gone = EXPIRING_COLLECTIONS.filter((name) => counts[name] < earlier[name]).map((name) => `${earlier[name] - counts[name]} of ${name}`);
        process.stdout.write(rest[0] === rest[1] ? `${total}\n` : `${total}, the same as before${gone.length > 0 ? ` but for what expired by itself (${gone.join(', ')})` : ''}\n`);
      }
      return differences.length === 0 ? 0 : 1;
    }
    case 'restart-policy': // <inspect.json>
      process.stdout.write(`${restartPolicyOf(first(readJson(rest[0])))}\n`);
      return 0;
    case 'backup-age': { // <backup dir>: whole minutes since the last good backup of the status file
      const at = Date.parse(readJson(`${rest[0]}/status/last-run.json`)?.lastSuccess?.at);
      if (Number.isNaN(at)) return 1;
      process.stdout.write(`${Math.floor((Date.now() - at) / 60000)}\n`);
      return 0;
    }
    default:
      process.stderr.write('usage: harden-lib.mjs redact|plan|run|hardening|same-data|restart-policy|backup-age ...\n');
      return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`harden-lib: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
