// OWN-D167: what harden-mongo.sh prints. A password can sit in more places of a container than its environment.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const exec = promisify(execFile);
const LIB = fileURLToPath(new URL('../../../../deploy/scripts/harden-lib.mjs', import.meta.url));

describe('harden-mongo, what is printed', () => {
  it('OWN-D167-AC-13 [unit] neither the shown inspect nor the shown docker run holds a value of the environment, the health check, the command, a label or a driver option; the harmless options stay readable, and the container is still made with the real ones', async () => {
    const word = (name: string): string => `synthetic-${name}`;
    const command = ['--replSet', 'rs0', '--wiredTigerCacheSizeGB=1', '--tlsCertificateKeyFilePassword', word('command'), `--ldapQueryPassword=${word('joined')}`, `-p${word('short')}`, word('bare'), '--dbpath', `mongodb://user:${word('address')}@host`];
    const inspect = {
      Id: 'c'.repeat(64),
      Image: 'sha256:image',
      Args: command,
      State: { Status: 'running', Error: `exec ${word('error')}`, Health: { Status: 'healthy', Log: [{ ExitCode: 0, Output: `ok ${word('output')}` }] } },
      Config: { Env: [`EXAMPLE=${word('environment')}`], Cmd: command, Entrypoint: ['docker-entrypoint.sh'], Labels: { note: word('label') }, Healthcheck: { Test: ['CMD', 'mongosh', '-p', word('health'), '--eval', 'db.hello()'], Retries: 3 } },
      HostConfig: { NetworkMode: 'bridge', RestartPolicy: { Name: 'always' }, LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', token: word('log') } } },
      NetworkSettings: { Networks: { bridge: {} } },
      Mounts: [],
    };
    const dir = mkdtempSync(join(tmpdir(), 'pp-harden-secrets-'));
    try {
      writeFileSync(join(dir, 'inspect.json'), JSON.stringify([inspect]));
      writeFileSync(join(dir, 'image.json'), JSON.stringify([{ Config: { Env: [], Cmd: ['mongod'], Entrypoint: ['docker-entrypoint.sh'] } }]));
      const run = async (...args: string[]): Promise<string> => { const { stdout, stderr } = await exec(process.execPath, [LIB, ...args], { cwd: dir }); return stdout + stderr; };
      const shell = { ...inspect, Config: { ...inspect.Config, Healthcheck: { Test: ['CMD-SHELL', `mongosh -p ${word('health')}`] } } };
      for (const [name, text] of [['redact', await run('redact', 'inspect.json')], ['plan', await run('plan', 'inspect.json', 'image.json', '--name', 'pm-mongo', '--harden')]] as const) {
        expect(text.match(/synthetic-\w+/g), name).toBe(null);
        for (const shown of ['--replSet', 'rs0', '--wiredTigerCacheSizeGB=1', '--tlsCertificateKeyFilePassword', '(hidden)', 'EXAMPLE', 'max-size']) expect(text, `${name} ${shown}`).toContain(shown);
      }
      writeFileSync(join(dir, 'inspect.json'), JSON.stringify([shell]));
      expect((await run('plan', 'inspect.json', 'image.json', '--name', 'pm-mongo')) + (await run('redact', 'inspect.json'))).not.toMatch(/synthetic-/);
      const lib = (await import(LIB)) as { planOf(inspect: unknown, image: unknown, options: unknown): { args: string[] } };
      const { args } = lib.planOf(inspect, { Config: { Cmd: ['mongod'], Entrypoint: ['docker-entrypoint.sh'] } }, { name: 'pm-mongo' });
      expect(args.slice(-command.length)).toEqual(command);
      expect(args[args.indexOf('--health-cmd') + 1]).toContain(word('health'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
