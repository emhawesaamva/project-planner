// SEC-502 (OWN-D160): the recorded dependency audit. No network: the record is written by `pnpm audit:record`.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditProblems, summarise } from '../../lib/audit.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const json = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const TODAY = '2026-12-28';
const none = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const answer = (advisories: object[], counts = {}) => ({ advisories: Object.fromEntries(advisories.map((entry, index) => [String(index), entry])), metadata: { vulnerabilities: { ...none, ...counts }, totalDependencies: 10 } });
const HIGH = { github_advisory_id: 'GHSA-test-0001', module_name: 'sample', severity: 'high', title: 'A sample', vulnerable_versions: '<2', patched_versions: '>=2' };
const waiver = { id: 'GHSA-test-0001', package: 'sample', reason: 'the code path is not used', reviewBy: '2027-01-15' };
const recordOf = (production: object, all = production) => ({ checkedOn: TODAY, lockfileSha256: 'x', production, all });

describe('SEC-502: the dependency audit is on record', () => {
  it('OWN-D160-AC-16 [unit] SEC-502: docs/dependency-audit.json is about the pnpm-lock.yaml of this tree, covers the production and the development dependencies, and holds no high or critical advisory without a waiver that has an id, a reason and a review date that has not passed', () => {
    const lock = createHash('sha256').update(readFileSync(join(root, 'pnpm-lock.yaml'))).digest('hex');
    const record = json('docs/dependency-audit.json');
    expect(auditProblems(record, json('docs/audit-waivers.json').waivers, lock, new Date().toISOString().slice(0, 10))).toEqual([]);
    expect(record.all.dependencies).toBeGreaterThan(record.production.dependencies);
  });

  it('OWN-D160-AC-17 [unit] SEC-502: a record of another lock file, an advisory without a waiver, a waiver without a reason, one past its review date and one that waives nothing each fail; an answer of the registry that is an error, empty or incomplete is never recorded', () => {
    const clean = summarise(answer([]));
    const found = summarise(answer([HIGH], { high: 1 }));
    expect(auditProblems(recordOf(clean), [], 'x', TODAY)).toEqual([]);
    expect(auditProblems(recordOf(clean), [], 'y', TODAY)).toHaveLength(1);
    expect(auditProblems(recordOf(found), [], 'x', TODAY)).toHaveLength(2); // production and all
    expect(auditProblems(recordOf(clean, found), [], 'x', TODAY)).toHaveLength(1); // a development dependency counts too
    expect(auditProblems(recordOf(found), [waiver], 'x', TODAY)).toEqual([]);
    expect(auditProblems(recordOf(found), [{ ...waiver, reason: '' }], 'x', TODAY)).toHaveLength(2);
    expect(auditProblems(recordOf(found), [waiver], 'x', '2027-01-16')).toHaveLength(2);
    expect(auditProblems(recordOf(clean), [waiver], 'x', TODAY)).toHaveLength(1);
    expect(auditProblems(recordOf({ ...found, advisories: [] }), [], 'x', TODAY)).toHaveLength(2);
    expect(auditProblems({}, [], 'x', TODAY).length).toBeGreaterThan(2);
    expect(auditProblems(recordOf(summarise(answer([{ ...HIGH, severity: 'moderate' }], { moderate: 1 }))), [], 'x', TODAY)).toEqual([]);
    for (const bad of [null, {}, { error: { code: 'ENOTFOUND' } }, { advisories: {} }, { ...answer([]), error: {} }, { ...answer([]), metadata: { vulnerabilities: none, totalDependencies: 0 } }, answer([], { high: 1 })]) expect(() => summarise(bad)).toThrow('nothing was recorded');
  });
});
