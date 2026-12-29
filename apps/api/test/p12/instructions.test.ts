// OWN-D15: the server instructions are built per request (the factory runs once per request), so they name the installation when `settings.installationName` is set and say
// "Project Planner" alone otherwise; the server name and resource URIs use the new names.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12instr');
});
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('server instructions (OWN-D15)', () => {
  it('OWN-D15 [mcp] the instructions read "Project Planner: ..." with no installation name and "Project Planner for <name>: ..." once it is set, on both protocol legs, without a restart; the server is project-planner and the guide is pp://guide', async () => {
    for (const mode of ['auto', 'legacy'] as const) {
      const plain = await h.connect(mode);
      expect(plain.getInstructions(), mode).toMatch(/^Project Planner: the team's project plan\. Read pp:\/\/guide /);
      expect(plain.getServerVersion()?.name, mode).toBe('project-planner');
    }
    await h.db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { installationName: 'Example Team' } });
    for (const mode of ['auto', 'legacy'] as const) {
      const named = await h.connect(mode);
      expect(named.getInstructions(), mode).toMatch(/^Project Planner for Example Team: the team's project plan\. Read pp:\/\/guide /);
      const resources = await named.readResource({ uri: 'pp://guide' });
      expect(JSON.stringify(resources)).toContain('Project Planner agent guide');
    }
    await h.db.collection('settings').updateOne({ _id: 'settings' as never }, { $set: { installationName: null } });
    expect((await h.connect()).getInstructions()).toMatch(/^Project Planner: /);
  });
});
