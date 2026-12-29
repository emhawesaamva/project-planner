import { describe, expect, it } from 'vitest';
import { DestructiveCommandRefused, assertDestructiveAllowed, uriHosts } from '../../src/db/guard.ts';
import { loadFixture } from '../../../../fixtures/synthetic/loader.ts';

const ok = { uri: 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', nodeEnv: 'test', dbName: 'pp_test_abc123_0' };

describe('destructive-command guard', () => {
  it('P00-AC-03 [unit] refuses seed --reset, reset, test global setup and loadFixture outside the allow-list (six refusing, three accepting cases)', async () => {
    const refusing: [string, Parameters<typeof assertDestructiveAllowed>[0]][] = [
      ['seed --reset in production', { command: 'seed --reset', ...ok, nodeEnv: 'production' }],
      ['reset with NODE_ENV unset', { command: 'reset', ...ok, nodeEnv: undefined }],
      ['test global setup against a remote host', { command: 'test global setup', ...ok, uri: 'mongodb://db.prod.example.net:27017/?replicaSet=rs0' }],
      ['seed --reset with a production database name', { command: 'seed --reset', ...ok, dbName: 'pp' }],
      ['reset with one remote host among several', { command: 'reset', ...ok, uri: 'mongodb://127.0.0.1:27017,db.prod.example.net:27017/?replicaSet=rs0' }],
      ['test global setup with a lookalike database name', { command: 'test global setup', ...ok, dbName: 'xpp_test_abc' }],
    ];
    for (const [label, input] of refusing) expect(() => assertDestructiveAllowed(input), label).toThrow(DestructiveCommandRefused);
    const accepting: [string, Parameters<typeof assertDestructiveAllowed>[0]][] = [
      ['test database on loopback', { command: 'test global setup', ...ok }],
      ['seed --reset on pp_dev in development', { command: 'seed --reset', ...ok, nodeEnv: 'development', dbName: 'pp_dev', uri: 'mongodb://localhost:27017/' }],
      ['scratch database on the Compose scratch service', { command: 'reset', ...ok, nodeEnv: 'development', dbName: 'pp_migrate_scratch_run1', uri: 'mongodb://mongo-scratch:27017/?replicaSet=rs0' }],
    ];
    for (const [label, input] of accepting) expect(() => assertDestructiveAllowed(input), label).not.toThrow();
    // loadFixture applies the same guard before anything else
    await expect(loadFixture(null, { target: 'x', uri: 'mongodb://db.prod.example.net/', dbName: 'pp', nodeEnv: 'production' })).rejects.toThrow(DestructiveCommandRefused);
    await expect(loadFixture(null, { target: 'x', ...ok })).resolves.toEqual({});
    expect(uriHosts(['mongodb', '://user:pw@a.example:27017,b.example:27018/db?x=1'].join(''))).toEqual(['a.example', 'b.example']);
  });
});
