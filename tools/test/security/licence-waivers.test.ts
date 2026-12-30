// SEC-502, SEC-504 (OWN-D154): a licence waiver is a record with an owner decision, a reason and a review date, and it stops
// waiving the day after that date. Before OWN-D154 nothing read the date: all seven waivers had passed theirs unseen.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLicences, daysBetween, licenceAllowed, waiverProblem } from '../../lib/licences.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const report = { MIT: [{ name: 'good', versions: ['1.0.0'] }], 'MPL-2.0': [{ name: 'tool', versions: ['2.0.0'] }] };
const waiver = { name: 'tool', licence: 'MPL-2.0', od: 'OD-X', reason: 'a build tool, used unmodified', reviewBy: '2027-01-31' };
const names = (list: { name: string }[]): string[] => list.map((entry) => entry.name);

describe('licence waivers', () => {
  it('OWN-D154-AC-18 [unit] SEC-502, SEC-504: a waiver waives up to and on its review date and is a violation the day after; one without its owner decision, reason or a real review date never waives; a waiver that matches nothing installed is reported; every recorded waiver is complete, was re-reviewed and says what was checked', () => {
    // the review date
    const on = checkLicences(report, [waiver], '2027-01-31');
    expect([names(on.violations), names(on.waived), on.waived[0]?.daysLeft, on.waived[0]?.od]).toEqual([[], ['tool'], 0, 'OD-X']);
    expect(checkLicences(report, [waiver], '2027-01-01').waived[0]?.daysLeft).toBe(30);
    // a package the owner accepted keeps its review date all the same (OWN-D159)
    expect([on.waived[0]?.ownerDecision, checkLicences(report, [{ ...waiver, ownerDecision: 'OWN-D9' }], '2027-01-31').waived[0]?.ownerDecision]).toEqual([null, 'OWN-D9']);
    expect(names(checkLicences(report, [{ ...waiver, ownerDecision: 'OWN-D9' }], '2027-02-01').violations)).toEqual(['tool']);
    const after = checkLicences(report, [waiver], '2027-02-01');
    expect([names(after.violations), names(after.waived)]).toEqual([['tool'], []]);
    expect((after.violations[0] as { waiver?: string } | undefined)?.waiver).toBe('its waiver passed its review date 2027-01-31 (OD-X)');
    expect([daysBetween('2026-12-28', '2027-01-11'), daysBetween('2027-01-12', '2027-01-11')]).toEqual([14, -1]);
    // an incomplete record never waives
    for (const [member, value] of [['od', ''], ['reason', '  '], ['reviewBy', undefined], ['reviewBy', 'soon'], ['reviewBy', '2027-02-30'], ['reviewBy', '27-01-31']] as const) {
      const broken = { ...waiver, [member]: value };
      expect(waiverProblem(broken), `${member}=${String(value)}`).not.toBeNull();
      expect(names(checkLicences(report, [broken], '2027-01-01').violations), `${member}=${String(value)}`).toEqual(['tool']);
    }
    expect(waiverProblem(waiver)).toBeNull();
    // a waiver for another licence of the same package does not waive, and a waiver nothing uses is reported
    expect(names(checkLicences(report, [{ ...waiver, licence: 'GPL-3.0' }], '2027-01-01').violations)).toEqual(['tool']);
    expect(checkLicences(report, [waiver, { ...waiver, name: 'gone' }], '2027-01-01').unused).toEqual([{ name: 'gone', licence: 'MPL-2.0' }]);
    // an allow-listed package needs no waiver and a waiver changes nothing for it
    expect(checkLicences({ MIT: [{ name: 'good', versions: ['1.0.0'] }] }, [], '2027-01-01')).toEqual({ checked: 1, violations: [], waived: [], unused: [] });

    // the recorded waivers: complete, re-reviewed, each saying what was checked; none claims "never shipped" for a production dependency
    const recorded = JSON.parse(readFileSync(`${root}docs/licence-waivers.json`, 'utf8')).waivers as Record<string, string>[];
    expect(recorded.length).toBeGreaterThan(0);
    for (const entry of recorded) {
      expect(waiverProblem(entry), entry.name).toBeNull();
      expect(entry.reviewedOn, entry.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(daysBetween(String(entry.reviewedOn), String(entry.reviewBy)), entry.name).toBeGreaterThan(0);
      // Owner 2026-12-30: a waiver the owner extended themselves (`ownerExtendedOn`, a real date) may run up to a year and a week; every other one at most a quarter.
      if (entry.ownerExtendedOn !== undefined) expect(entry.ownerExtendedOn, entry.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(daysBetween(String(entry.reviewedOn), String(entry.reviewBy)), `${entry.name}: at most a quarter between reviews, a year when the owner extended it`).toBeLessThanOrEqual(entry.ownerExtendedOn === undefined ? 92 : 373);
      expect(String(entry.review).length, entry.name).toBeGreaterThan(40);
    }
    // what `pnpm why --prod` shows is said, not hidden: the packages the production install holds are marked for the owner
    const production = spawnSync('pnpm', ['why', '-r', '--prod', '--json', ...recorded.map((entry) => String(entry.name))], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(production.status).toBe(0);
    for (const entry of recorded) {
      const inProduction = production.stdout.includes(`"${entry.name}"`);
      expect([entry.name, typeof entry.needsOwner === 'string' || typeof entry.ownerDecision === 'string' || !inProduction]).toEqual([entry.name, true]);
      if (inProduction) expect(String(entry.scope), entry.name).toMatch(/^production/);
    }
    // OWN-D159: the owner accepted BlueOak-1.0.0 for these two in production; the acceptance is theirs alone and the licence is on no list
    const accepted = recorded.filter((entry) => entry.ownerDecision !== undefined);
    expect(accepted.map((entry) => [entry.name, entry.licence, entry.ownerDecision]).sort()).toEqual([['@isaacs/nonrecursive-glob-match', 'BlueOak-1.0.0', 'OWN-D159'], ['minimatch', 'BlueOak-1.0.0', 'OWN-D159']]);
    for (const entry of accepted) expect(entry.reason, entry.name).toContain('OWN-D159');
    expect(recorded.filter((entry) => typeof entry.needsOwner === 'string')).toEqual([]);
    expect(licenceAllowed('BlueOak-1.0.0')).toBe(false);
  });
});
