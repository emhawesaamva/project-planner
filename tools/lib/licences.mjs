// SEC-504 licence allow-list. MongoDB's SSPL is a server image, not an npm dependency (SEC-505).
export const ALLOWED_LICENCES = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'CC0-1.0']);

/** Splits an SPDX expression such as `(MIT OR Apache-2.0)` into its identifiers. */
function identifiers(expression) {
  return expression.replace(/[()]/g, ' ').split(/\s+(?:OR|AND|WITH)\s+|\s+/).filter(Boolean);
}

/** An `OR` expression passes when one branch is allowed; `AND` needs every identifier allowed. */
export function licenceAllowed(expression) {
  if (typeof expression !== 'string' || expression.trim() === '') return false;
  if (/\bAND\b/.test(expression)) return identifiers(expression).filter((id) => id !== 'OR').every((id) => ALLOWED_LICENCES.has(id));
  return identifiers(expression).some((id) => ALLOWED_LICENCES.has(id));
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day written `YYYY-MM-DD`. */
function isDay(value) {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** What is wrong with a waiver as a record (SEC-502: id, reason, review date), or null. */
export function waiverProblem(waiver) {
  for (const member of ['name', 'licence', 'od', 'reason']) {
    if (typeof waiver?.[member] !== 'string' || waiver[member].trim() === '') return `no ${member}`;
  }
  if (!isDay(waiver.reviewBy)) return 'no review date (reviewBy, YYYY-MM-DD)';
  return null;
}

/**
 * SEC-504, SEC-502 (OWN-D154). A waiver waives only while it is a complete record (the owner decision it waits for, a
 * reason, a review date) and its review date has not passed: after that day the package is a violation again, so a
 * waiver cannot outlive its review unseen. Before OWN-D154 nothing read `reviewBy`.
 *
 * @param {Record<string, { name: string, versions?: string[], license?: string }[]>} report `pnpm licenses list --json`
 * @param {object[]} waivers `docs/licence-waivers.json`
 * @param {string} today `YYYY-MM-DD`
 */
export function checkLicences(report, waivers = [], today = new Date().toISOString().slice(0, 10)) {
  const violations = [];
  const waived = [];
  const used = new Set();
  let checked = 0;
  for (const [licence, packages] of Object.entries(report)) {
    for (const pkg of packages) {
      checked += 1;
      if (licenceAllowed(licence)) continue;
      const entry = { name: pkg.name, version: pkg.versions?.[0] ?? '?', licence: licence || 'missing' };
      // A waiver is a recorded, owner-visible decision request (id, reason, review date), never a silent pass.
      const waiver = waivers.find((candidate) => candidate.name === pkg.name && candidate.licence === entry.licence);
      if (!waiver) {
        violations.push(entry);
        continue;
      }
      used.add(waiver);
      const problem = waiverProblem(waiver);
      if (problem) violations.push({ ...entry, waiver: `its waiver is incomplete: ${problem}` });
      else if (daysBetween(today, waiver.reviewBy) < 0) violations.push({ ...entry, waiver: `its waiver passed its review date ${waiver.reviewBy} (${waiver.od})` });
      else waived.push({ ...entry, od: waiver.od, reviewBy: waiver.reviewBy, daysLeft: daysBetween(today, waiver.reviewBy), needsOwner: typeof waiver.needsOwner === 'string' ? waiver.needsOwner : null, ownerDecision: typeof waiver.ownerDecision === 'string' ? waiver.ownerDecision : null });
    }
  }
  /** Waivers that match no installed package: the record is out of date. */
  const unused = waivers.filter((waiver) => !used.has(waiver)).map((waiver) => ({ name: waiver.name, licence: waiver.licence }));
  return { checked, violations, waived, unused };
}
