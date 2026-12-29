// P12-AC-09 (MCP-607): the Inspector smoke `tools/mcp-smoke.mjs` against a local server: exit 0, and a bad token exits 3.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await startHarness('p12smoke');
}, 60_000);
afterAll(async () => {
  await h.close();
  await dropTestDbs();
});

describe('Inspector smoke', () => {
  it('P12-AC-09 [mcp] the Inspector CLI smoke exits 0 for tools/list, plan_summary, list_projects, get_project and resources/read pp://guide, and a bad token exits 3', async () => {
    const script = fileURLToPath(new URL('../../../../tools/mcp-smoke.mjs', import.meta.url));
    // async: the server runs in this process, so a blocking spawn would starve it
    const run = await new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve) => {
      const child = spawn(process.execPath, [script, h.url], { env: { ...process.env, PP_API_TOKEN: h.token } });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += String(chunk)));
      child.stderr.on('data', (chunk) => (stderr += String(chunk)));
      child.on('close', (status) => resolve({ stdout, stderr, status }));
    });
    expect(run.stdout, run.stderr).toMatch(/ok {3}tools\/list/);
    expect(run.stdout).toMatch(/ok {3}tools\/call plan_summary/);
    expect(run.stdout).toMatch(/ok {3}tools\/call list_projects/);
    expect(run.stdout).toMatch(/ok {3}tools\/call get_project/);
    expect(run.stdout).toMatch(/ok {3}resources\/read pp:\/\/guide/);
    expect(run.stdout).toMatch(/ok {3}bad token exits 3/);
    expect(run.stdout).not.toContain(h.token);
    expect(run.status).toBe(0);
  }, 420_000);
});
