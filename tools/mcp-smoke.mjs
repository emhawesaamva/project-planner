// MCP-607, `pnpm test:mcp`: the black-box smoke of the MCP endpoint with the MCP Inspector CLI (pinned, run through npx; it is not a
// repository dependency). Usage: with PP_API_TOKEN set in the environment, run node tools/mcp-smoke.mjs [server-url]   (default http://127.0.0.1:3000/mcp).
// The token is read only from the environment and is never printed. Against a URL that is not loopback only the read-only calls
// run and the bad-token case is skipped (no failed sign-in is recorded on production). Exit 0 = every check passed.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const INSPECTOR = '@modelcontextprotocol/inspector@2.17.0';
const url = process.argv[2] ?? 'http://127.0.0.1:3000/mcp';
const token = process.env.PP_API_TOKEN;
if (!token) {
  process.stderr.write('PP_API_TOKEN must be set in the environment\n');
  process.exit(2);
}
const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
// The Inspector writes ~/.mcp-inspector: keep it inside the repository folder (GR-02), git-ignored.
const home = fileURLToPath(new URL('../.mcp-smoke-home', import.meta.url));
mkdirSync(home, { recursive: true });

function inspector(bearer, extra) {
  const args = ['--yes', INSPECTOR, '--cli', '--transport', 'http', '--server-url', url, '--header', `Authorization: Bearer ${bearer}`, ...extra];
  return spawnSync('npx', args, { env: { ...process.env, HOME: home, npm_config_engine_strict: 'false', MCP_CATALOG_PATH: `${home}/catalog.json` }, encoding: 'utf8', timeout: 120_000 });
}

const steps = [
  ['tools/list', ['--method', 'tools/list']],
  ['tools/call plan_summary', ['--method', 'tools/call', '--tool-name', 'plan_summary']],
  ['tools/call list_projects', ['--method', 'tools/call', '--tool-name', 'list_projects', '--tool-arg', 'limit=3']],
  ['resources/read pp://guide', ['--method', 'resources/read', '--uri', 'pp://guide']],
];
let failed = 0;
for (const [label, extra] of steps) {
  const result = inspector(token, extra);
  process.stdout.write(`${result.status === 0 ? 'ok  ' : 'FAIL'} ${label} (exit ${result.status})\n`);
  if (result.status !== 0) failed += 1;
}
// get_project needs a key: take the first project of list_projects.
const listed = inspector(token, ['--method', 'tools/call', '--tool-name', 'list_projects', '--tool-arg', 'limit=1']);
const firstKey = () => {
  try {
    return JSON.parse(listed.stdout)?.structuredContent?.data?.[0]?.key ?? null;
  } catch {
    return null;
  }
};
const key = firstKey();
if (key) {
  const result = inspector(token, ['--method', 'tools/call', '--tool-name', 'get_project', '--tool-arg', `projectRef=${key}`]);
  process.stdout.write(`${result.status === 0 ? 'ok  ' : 'FAIL'} tools/call get_project (exit ${result.status})\n`);
  if (result.status !== 0) failed += 1;
} else process.stdout.write('skip tools/call get_project (the plan has no project)\n');
if (loopback) {
  const result = inspector(`${token}x`, ['--method', 'tools/list']);
  const ok = result.status === 3;
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} bad token exits 3 (exit ${result.status})\n`);
  if (!ok) failed += 1;
}
process.exit(failed === 0 ? 0 : 1);
