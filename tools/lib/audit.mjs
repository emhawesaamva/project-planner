// SEC-502 (OWN-D160): the dependency audit as a recorded result. `pnpm audit:record` asks the registry about every installed package,
// production and all, and writes the answer to docs/dependency-audit.json with the hash of the lock file it is about. The test reads
// that record without a network: it holds for this lock file, and no high or critical advisory is without a waiver. A dependency that
// changes makes the record stale, and the test fails until the audit was asked again. Pure functions; the CLI does the I/O.
import { waiverProblem as licenceWaiverProblem, daysBetween } from './licences.mjs';

export const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
/** What needs a waiver (SEC-502). The others are recorded and shown. */
const BLOCKING = new Set(['high', 'critical']);

/**
 * One `pnpm audit --json` answer as it is recorded. Throws when it is no complete answer (a registry that could not be reached or
 * refused): what was not checked is never recorded as clean.
 */
export function summarise(report) {
  const counts = report?.metadata?.vulnerabilities;
  const total = report?.metadata?.totalDependencies;
  if (report?.error || typeof report?.advisories !== 'object' || report.advisories === null || !counts || SEVERITIES.some((name) => !Number.isInteger(counts[name])) || !Number.isInteger(total) || total < 1) {
    throw new Error('the registry gave no complete answer: nothing was recorded');
  }
  const advisories = Object.values(report.advisories)
    .map((entry) => ({ id: String(entry.github_advisory_id ?? entry.id), package: String(entry.module_name), severity: String(entry.severity), title: String(entry.title), vulnerable: String(entry.vulnerable_versions ?? ''), patched: String(entry.patched_versions ?? '') }))
    .sort((a, b) => a.package.localeCompare(b.package) || a.id.localeCompare(b.id));
  if (advisories.length === 0 && SEVERITIES.some((name) => counts[name] > 0)) throw new Error('the answer counts advisories it does not name: nothing was recorded');
  return { dependencies: total, counts: Object.fromEntries(SEVERITIES.map((name) => [name, counts[name]])), advisories };
}

/** What is wrong with an audit waiver as a record (id, reason, review date), or null: the rule of the licence waivers. */
export const waiverProblem = (waiver) => licenceWaiverProblem({ name: waiver?.id, licence: 'advisory', od: waiver?.package, reason: waiver?.reason, reviewBy: waiver?.reviewBy });

/**
 * Why a record does not hold today; an empty list passes.
 * @param {{ lockfileSha256?: string, checkedOn?: string, production?: object, all?: object }} record docs/dependency-audit.json
 * @param {object[]} waivers docs/audit-waivers.json
 * @param {string} lockfileSha256 of the lock file as it is now
 * @param {string} today `YYYY-MM-DD`
 */
export function auditProblems(record, waivers, lockfileSha256, today) {
  const problems = [];
  if (record?.lockfileSha256 !== lockfileSha256) problems.push('the record is about another pnpm-lock.yaml: run `pnpm audit:record`');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record?.checkedOn ?? '') || daysBetween(record.checkedOn, today) < 0) problems.push('the record has no day, or one that has not come');
  const used = new Set();
  for (const part of ['production', 'all']) {
    const result = record?.[part];
    if (!Array.isArray(result?.advisories) || !Number.isInteger(result.dependencies) || result.dependencies < 1) {
      problems.push(`${part}: not recorded`);
      continue;
    }
    for (const advisory of result.advisories) {
      const waiver = waivers.find((entry) => entry.id === advisory.id && entry.package === advisory.package);
      if (waiver) used.add(waiver);
      if (!BLOCKING.has(advisory.severity)) continue;
      const label = `${part}: ${advisory.severity} ${advisory.id} in ${advisory.package}`;
      const fault = waiver ? waiverProblem(waiver) : 'no waiver';
      if (fault) problems.push(`${label}: ${fault}`);
      else if (daysBetween(today, waiver.reviewBy) < 0) problems.push(`${label}: its waiver passed its review date ${waiver.reviewBy}`);
    }
    // the counts are the registry's own: an advisory left out of the list shows here
    for (const name of BLOCKING) if (result.counts?.[name] > 0 && !result.advisories.some((advisory) => advisory.severity === name)) problems.push(`${part}: ${result.counts[name]} ${name} counted and not named`);
  }
  for (const waiver of waivers) if (!used.has(waiver)) problems.push(`a waiver names ${waiver.id}, which the audit does not report: remove it`);
  return problems;
}
