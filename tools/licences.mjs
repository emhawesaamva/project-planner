// `pnpm licences` (SEC-504): production and build dependencies must carry an allow-listed licence. A package outside the
// list passes only on a waiver that names the owner decision it waits for, a reason and a review date that has not passed
// (SEC-502, OWN-D154): an expired or incomplete waiver fails the check.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { checkLicences } from './lib/licences.mjs';

/** A review date this close is said loudly on every run, so that it is seen before the check starts failing. */
const DUE_SOON_DAYS = 14;

const raw = execFileSync('pnpm', ['licenses', 'list', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const waivers = existsSync('docs/licence-waivers.json') ? JSON.parse(readFileSync('docs/licence-waivers.json', 'utf8')).waivers : [];
const result = checkLicences(JSON.parse(raw), waivers);
for (const entry of result.waived) {
  process.stdout.write(`licences: ${entry.ownerDecision ? `ACCEPTED by the owner (${entry.ownerDecision}, ${entry.od};` : `WAIVED (pending owner decision ${entry.od};`} review by ${entry.reviewBy}, ${entry.daysLeft} day(s) left) ${entry.name}@${entry.version}: ${entry.licence}\n`);
  if (entry.needsOwner) process.stderr.write(`licences: NEEDS THE OWNER (${entry.od}) ${entry.name}@${entry.version}: ${entry.needsOwner}\n`);
  else if (entry.daysLeft <= DUE_SOON_DAYS) process.stderr.write(`licences: REVIEW DUE in ${entry.daysLeft} day(s) (${entry.reviewBy}): the waiver of ${entry.name}; after that day this check fails\n`);
}
for (const entry of result.unused) process.stderr.write(`licences: a waiver names ${entry.name} (${entry.licence}), which is not installed: remove it from docs/licence-waivers.json\n`);
for (const violation of result.violations) process.stderr.write(`licences: ${violation.name}@${violation.version}: ${violation.licence}${violation.waiver ? ` - ${violation.waiver}` : ''}\n`);
if (result.violations.length > 0) {
  process.stderr.write(`licences: ${result.violations.length} package(s) outside the allow-list\n`);
  process.exit(1);
}
process.stdout.write(`licences: ${result.checked} packages checked; ${result.waived.filter((entry) => entry.ownerDecision).length} accepted by the owner, ${result.waived.filter((entry) => !entry.ownerDecision).length} waived (owner decisions pending), the rest allow-listed\n`);
