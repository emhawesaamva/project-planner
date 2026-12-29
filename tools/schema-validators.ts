// `pnpm schema:validators` (DM-003): prints the `$jsonSchema` generated for every registered collection schema.
import { VALIDATORS, buildValidator } from '@pp/schema';

const entries = Object.entries(VALIDATORS);
if (entries.length === 0) {
  console.log('schema:validators: no collection schema is registered yet (P0); the generator is exercised by its unit test');
}
for (const [name, schema] of entries) {
  if (schema) console.log(`${name}: ${JSON.stringify(buildValidator(schema))}`);
}
