// `pnpm api:client` (API-114) writes apps/web/src/api/generated/schema.d.ts from the committed OpenAPI document with
// openapi-typescript; `--check` (QA-113, API-115 b) regenerates in memory and fails when the committed file differs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

const SOURCE = new URL('../apps/api/openapi/openapi.json', import.meta.url);
const TARGET = fileURLToPath(new URL('../apps/web/src/api/generated/schema.d.ts', import.meta.url));

const text = astToString(await openapiTS(SOURCE));

if (process.argv.includes('--check')) {
  const committed = existsSync(TARGET) ? readFileSync(TARGET, 'utf8') : null;
  if (committed !== text) {
    process.stderr.write('api:client:check FAILED: apps/web/src/api/generated/schema.d.ts differs from the client generated from openapi.json; run `pnpm api:client` and commit the result\n');
    process.exit(1);
  }
  process.stdout.write('api:client:check: generated client equals the committed file\n');
} else {
  mkdirSync(dirname(TARGET), { recursive: true });
  writeFileSync(TARGET, text);
  process.stdout.write('api:client: wrote apps/web/src/api/generated/schema.d.ts\n');
}
