// SEC-211, SEC-420, SEC-421, SEC-425: the write-time guard over the shared `scanText` of `packages/schema` (SEC-423).
// A `reject` finding is a 422 `sensitive_content` naming the field path and the rule, never the value; a `warn` finding
// never blocks and comes back as a warning of the write. There is no bypass, no allow-list parameter and no setting: the
// `usr_system` and migration actors pass through the same function (SEC-424). Nothing here logs or stores the text.
import { scanText } from '@pp/schema';
import { DomainError } from '../problem/problem.ts';
import type { ProblemError } from '../problem/problem.ts';
import type { OpWarning } from '../registry/types.ts';

/** Every string leaf of a JSON value with its JSON Pointer path (bounded depth, so a hostile payload cannot recurse far). */
export function* stringLeaves(value: unknown, path: string, depth = 0): Generator<{ path: string; text: string }> {
  if (typeof value === 'string') yield { path, text: value };
  else if (depth < 12 && Array.isArray(value)) for (const [index, item] of value.entries()) yield* stringLeaves(item, `${path}/${index}`, depth + 1);
  else if (depth < 12 && value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) yield* stringLeaves(item, `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, depth + 1);
}

const WARN_MESSAGES: Record<string, string> = {
  possible_pay_figure: 'The text looks like it mentions a pay figure. Pay figures are not kept here.',
  possible_dob: 'The text looks like it contains a date of birth. Personal dates are not kept here.',
};

/**
 * Scans `fields` (JSON Pointer path to value). Throws 422 `sensitive_content` when any finding rejects; otherwise returns
 * the warnings (`code` = rule) of the `warn` findings, one per rule and path.
 */
export function guardText(fields: Record<string, unknown>): OpWarning[] {
  const errors: ProblemError[] = [];
  const warnings: OpWarning[] = [];
  for (const [path, value] of Object.entries(fields)) {
    for (const leaf of stringLeaves(value, path)) {
      const findings = scanText(leaf.text);
      const rejected = findings.find((finding) => finding.severity === 'reject');
      if (rejected) {
        errors.push({ source: 'body', path: leaf.path, code: rejected.rule, message: 'The text contains something shaped like a credential or personal identifier.' });
        continue;
      }
      for (const rule of new Set(findings.map((finding) => finding.rule))) {
        warnings.push({ code: rule, severity: 'warning', message: WARN_MESSAGES[rule] ?? 'The text may contain sensitive content.', path: leaf.path });
      }
    }
  }
  if (errors.length > 0) throw new DomainError('sensitive_content', { detail: 'The text contains something that must not be stored and was not saved.', errors: errors.slice(0, 100) });
  return warnings;
}

/** Counts findings per rule over a set of texts, for `pp audit:content`; never returns text (SEC-422). */
export function countFindings(texts: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts) for (const finding of scanText(text)) counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);
  return counts;
}
