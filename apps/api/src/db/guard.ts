// OPS-104: destructive commands (seed --reset, reset, test global setup, loadFixture) abort unless the environment,
// the host and the database name are all on the allow-list, so a leaked production URI cannot be wiped.

export const ALLOWED_NODE_ENVS = ['test', 'development'] as const;
/** Loopback plus the Compose service names of compose.dev.yaml (OPS-101, OPS-104). */
export const ALLOWED_HOSTS = ['127.0.0.1', 'localhost', 'mongo', 'mongo-scratch'] as const;
export const ALLOWED_DB_PREFIXES = ['pp_test_', 'pp_migrate_scratch_'] as const;
export const ALLOWED_DB_NAMES = ['pp_dev'] as const;

export class DestructiveCommandRefused extends Error {
  readonly reason: string;
  constructor(command: string, reason: string) {
    super(`refused: ${command} (${reason})`);
    this.name = 'DestructiveCommandRefused';
    this.reason = reason;
  }
}

/** Host names of a `mongodb://` URI (credentials and options stripped); `[]` when the URI cannot be read. */
export function uriHosts(uri: string): string[] {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri);
  if (!match?.[1]) return [];
  return match[1].split(',').map((hostPort) => {
    const host = hostPort.startsWith('[') ? hostPort.slice(1, hostPort.indexOf(']')) : (hostPort.split(':')[0] ?? '');
    return host;
  });
}

export interface GuardInput {
  command: string;
  nodeEnv: string | undefined;
  uri: string;
  dbName: string;
}

/** Throws `DestructiveCommandRefused` unless every condition holds. */
export function assertDestructiveAllowed(input: GuardInput): void {
  const { command, nodeEnv, uri, dbName } = input;
  if (!(ALLOWED_NODE_ENVS as readonly string[]).includes(nodeEnv ?? '')) {
    throw new DestructiveCommandRefused(command, 'NODE_ENV must be test or development');
  }
  const hosts = uriHosts(uri);
  if (hosts.length === 0 || !hosts.every((host) => (ALLOWED_HOSTS as readonly string[]).includes(host))) {
    throw new DestructiveCommandRefused(command, 'the database host is not loopback or a development Compose service');
  }
  const nameOk =
    (ALLOWED_DB_NAMES as readonly string[]).includes(dbName) || ALLOWED_DB_PREFIXES.some((prefix) => dbName.startsWith(prefix));
  if (!nameOk) {
    throw new DestructiveCommandRefused(command, 'the database name is not pp_dev, pp_test_* or pp_migrate_scratch_*');
  }
}
