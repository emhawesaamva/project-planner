// API-111 (4), API-115: every operation example is validated against the schemas it documents; a failing example fails
// the build. Request parts are parsed with the strict input schemas, a success response against the envelope's `data`
// schema, a problem example against the Problem schema.
import { ProblemSchema } from '@pp/schema';
import type { OperationDef } from '../registry/types.ts';
import { isProblemCode } from '../problem/catalogue.ts';

export function validateExamples(operations: readonly OperationDef[]): string[] {
  const failures: string[] = [];
  for (const operation of operations) {
    for (const example of operation.examples) {
      const label = `${operation.name} example "${example.name}"`;
      const status = example.status ?? operation.rest.successStatus;
      for (const part of ['path', 'query', 'body'] as const) {
        const given = example.request?.[part];
        const schema = operation.input[part];
        if (given === undefined) continue;
        if (!schema) {
          failures.push(`${label}: has a request ${part} but the operation declares none`);
          continue;
        }
        const parsed = schema.safeParse(given);
        if (!parsed.success) failures.push(`${label}: request ${part} is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
      }
      if (status >= 400) {
        if (operation.rest.bare && !(example.response as { code?: unknown } | null)?.code) {
          // A bare failure body (`{"status":"fail"}`) is its own shape, not the success output.
          if (typeof example.response !== 'object' || example.response === null || Object.keys(example.response).join() !== 'status') failures.push(`${label}: bare failure body is not {status}`);
          continue;
        }
        const parsed = ProblemSchema.safeParse(example.response);
        if (!parsed.success) failures.push(`${label}: not a problem document: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
        else if (!isProblemCode(parsed.data.code)) failures.push(`${label}: code ${parsed.data.code} is not in the catalogue`);
        else if (parsed.data.status !== status) failures.push(`${label}: problem status ${parsed.data.status} differs from the example status ${status}`);
        continue;
      }
      const response = example.response as Record<string, unknown> | null;
      if (operation.outputKind === 'none') {
        if (response !== null && response !== undefined) failures.push(`${label}: a 204 example has no body`);
        continue;
      }
      if (operation.rest.bare) {
        const parsed = operation.output.safeParse(response);
        if (!parsed.success) failures.push(`${label}: response is invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
        continue;
      }
      if (!response || typeof response !== 'object' || !('data' in response)) {
        failures.push(`${label}: response has no data member`);
        continue;
      }
      const parsed = operation.output.safeParse(response.data);
      if (!parsed.success) failures.push(`${label}: response data is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    }
  }
  return failures;
}
