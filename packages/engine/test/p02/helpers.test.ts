import { readFileSync, readdirSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import {
  addDays, addWorkingDays, ceil1, dayNumber, firstDayOfMonthAfter, fmtNum, frac, fracText, fromDayNumber, isoWeekday, isWeekday,
  mondayOf, monthEnd, monthIndex, monthLabel, monthStart, nextWorkingDay, pct1, pctText, percent1Text, percentText, rateText, roundHalfUp,
} from '../../src/index.ts';

const srcDir = new URL('../../src/', import.meta.url).pathname;
const root = new URL('../../../../', import.meta.url).pathname;

describe('engine skeleton', () => {
  it('P02-AC-04 [unit] the engine is pure; date and rounding helpers pass the goldens of BR-GEN-2 and BR-GEN-3; new Date( on a plan date is rejected by lint', async () => {
    // BR-GEN-1: no I/O, no clock, no randomness, no locale, no Date at all in the sources
    for (const file of readdirSync(srcDir)) {
      const code = readFileSync(`${srcDir}${file}`, 'utf8').replace(/\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/\bnew Date\b|Date\.(now|UTC|parse)|\bIntl\b|Math\.random|process\.|from 'node:|toLocale|require\(/);
    }

    // BR-GEN-2: day numbers, leap years, month ends
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(dayNumber('1970-01-02')).toBe(1);
    expect(dayNumber('1969-12-31')).toBe(-1);
    expect(fromDayNumber(dayNumber('2028-02-29'))).toBe('2028-02-29');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2100-02-28', 1)).toBe('2100-03-01'); // 2100 is not a leap year
    expect(addDays('2000-02-28', 2)).toBe('2000-03-01'); // 2000 is
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(monthEnd(monthIndex('2028-02-10'))).toBe('2028-02-29');
    expect(monthEnd(monthIndex('2027-02-10'))).toBe('2027-02-28');
    expect(monthEnd(monthIndex('2026-12-04'))).toBe('2026-12-31');
    expect(monthStart(monthIndex('2026-12-04'))).toBe('2026-12-01');
    expect(firstDayOfMonthAfter('2026-12-31')).toBe('2027-01-01');
    expect(monthLabel(monthIndex('2026-12-04'))).toBe('Dec 26');
    expect(monthLabel(monthIndex('2027-01-15'))).toBe('Jan 27');

    // weekdays and the ISO week key at year boundaries (Monday of the week; never the ISO week-year)
    expect(isoWeekday('2026-12-04')).toBe(5); // Friday, the fixture's today
    expect(isoWeekday('2027-02-01')).toBe(1); // Monday, the Y21 start
    expect(isoWeekday('2027-02-27')).toBe(6);
    expect(isoWeekday('2027-02-28')).toBe(7);
    expect(isWeekday('2027-02-26')).toBe(true);
    expect(isWeekday('2027-02-27')).toBe(false);
    expect(mondayOf('2026-12-31')).toBe('2026-12-28');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28'); // ISO week 53 of 2026 runs into January
    expect(mondayOf('2024-12-30')).toBe('2024-12-30'); // a Monday, ISO week 1 of 2025
    expect(mondayOf('2025-01-05')).toBe('2024-12-30');
    expect(nextWorkingDay('2027-02-27')).toBe('2027-03-01');
    expect(nextWorkingDay('2027-02-26')).toBe('2027-02-26');
    expect(addWorkingDays('2027-02-26', 1)).toBe('2027-03-01');
    expect(addWorkingDays('2027-02-01', 0)).toBe('2027-02-01');
    expect(addWorkingDays('2027-02-01', 10)).toBe('2027-02-16'); // over Mon 2027-02-15, a holiday (OWN-D99)

    // BR-GEN-3: rounding and text
    expect(roundHalfUp(2.5)).toBe(3);
    expect(roundHalfUp(2.4999)).toBe(2);
    expect(roundHalfUp(0)).toBe(0);
    expect(frac(1.0005)).toBe(1.001);
    expect(frac(0.3333333)).toBe(0.333);
    expect(pct1(45.04)).toBe(45);
    expect(pct1(23.913043)).toBe(23.9);
    expect(fracText(0.5)).toBe('0.5');
    expect(fracText(0)).toBe('0');
    expect(fracText(1)).toBe('1');
    expect(fracText(null)).toBe('');
    expect(fracText(100)).toBe('100');
    expect(pctText(87.5)).toBe('87.5');
    expect(pctText(60)).toBe('60');
    expect(percentText(0.62)).toBe('62%');
    expect(percent1Text(45)).toBe('45.0%');
    expect(percent1Text(23.913043)).toBe('23.9%');
    expect(percent1Text(115)).toBe('115.0%');
    expect(rateText(0.56)).toBe('56%');
    expect(rateText(0.565)).toBe('56.5%');
    expect(rateText(1.5)).toBe('150%');
    expect(ceil1(66.9642857)).toBe(67);
    expect(ceil1(26.7857143)).toBe(26.8);
    expect(ceil1(67.0000000001)).toBe(67);
    expect(fmtNum(25)).toBe('25');
    expect(fmtNum(12.5)).toBe('12.5');
    expect(fmtNum(0.375)).toBe('0.375');

    // CV-04: the lint rule rejects `new Date(` on a plan date and accepts the helpers
    const eslint = new ESLint({ cwd: root });
    const lint = async (code: string) => ((await eslint.lintText(code, { filePath: `${root}packages/engine/src/example.ts` }))[0]?.messages ?? []).map((m) => m.ruleId);
    expect(await lint("export const a = (project: { startDate: string }) => new Date(project.startDate);\n")).toContain('pp/no-new-date-plan-date');
    expect(await lint("import { addDays } from './dates.ts';\nexport const a = (start: string) => addDays(start, 1);\n")).not.toContain('pp/no-new-date-plan-date');
  });
});
