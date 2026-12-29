// `pnpm api:openapi` (API-113, API-120) and `pnpm openapi:check` (API-115 a, e): generate the OpenAPI document from the
// production registry, write or compare apps/api/openapi/openapi.json, and validate it as OpenAPI 3.1.
//   write mode (default): when the document differs from the committed one the API minor is increased first, then the
//   document is regenerated in a fresh process so examples that quote the version agree with it.
//   --check: regenerate in memory and fail on any difference from the committed file; also validates the document and
//   the examples. Nothing is written.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Validator } from '@seriousme/openapi-schema-validator';
import { APP_NAME } from '@pp/schema';
import { generateOpenApi, serialiseOpenApi } from '../apps/api/src/openapi/generate.ts';
import { validateExamples } from '../apps/api/src/openapi/examples.ts';
import { PRODUCTION_OPERATIONS } from '../apps/api/src/registry/index.ts';
import { API_MINOR } from '../apps/api/src/api-version.ts';

const OPENAPI_FILE = fileURLToPath(new URL('../apps/api/openapi/openapi.json', import.meta.url));
const VERSION_FILE = fileURLToPath(new URL('../apps/api/openapi/api-version.json', import.meta.url));

const args = new Set(process.argv.slice(2));
const document = generateOpenApi(PRODUCTION_OPERATIONS, { productName: APP_NAME, minor: API_MINOR });
const text = serialiseOpenApi(document);
const version = (document.info as { version: string }).version;

async function validate(): Promise<string[]> {
  const problems = validateExamples(PRODUCTION_OPERATIONS);
  const result = await new Validator().validate(document);
  if (!result.valid) problems.push(`not valid OpenAPI 3.1: ${JSON.stringify(result.errors)}`);
  return problems;
}

const problems = await validate();
if (problems.length > 0) {
  process.stderr.write(`openapi: ${problems.length} problem(s)\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  process.exit(1);
}

const committed = existsSync(OPENAPI_FILE) ? readFileSync(OPENAPI_FILE, 'utf8') : null;

if (args.has('--check')) {
  if (committed !== text) {
    process.stderr.write('openapi:check FAILED: apps/api/openapi/openapi.json differs from the document generated from the registry; run `pnpm api:openapi` and commit the result\n');
    process.exit(1);
  }
  process.stdout.write(`openapi:check: valid OpenAPI 3.1, equals the committed file (info.version ${version})\n`);
} else if (committed === text) {
  process.stdout.write('api:openapi: no change\n');
} else if (committed !== null && !args.has('--no-bump')) {
  writeFileSync(VERSION_FILE, `${JSON.stringify({ minor: API_MINOR + 1 }, null, 2)}\n`);
  const again = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--no-bump'], { stdio: 'inherit' });
  process.exit(again.status ?? 1);
} else {
  writeFileSync(OPENAPI_FILE, text);
  process.stdout.write(`api:openapi: wrote apps/api/openapi/openapi.json (info.version ${version})\n`);
}
