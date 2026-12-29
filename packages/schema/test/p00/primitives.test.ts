import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Line, Md, Name, PlanDate, Timestamp, decimalPlaces, md, n, roundHalfAwayFromZero, text } from '../../src/index.ts';

function issueCodes(result: { success: boolean; error?: z.ZodError }): string[] {
  return (result.error?.issues ?? []).map((issue) => String((issue as { params?: { code?: string } }).params?.code ?? issue.code));
}

describe('primitives', () => {
  it('P00-AC-08 [unit] PlanDate, Timestamp, text and md limits, precision and rounding (table-driven)', () => {
    // PlanDate: real days only (DM-012)
    const planDates: [string, boolean][] = [
      ['2027-02-28', true], ['2027-02-30', false], ['2028-02-29', true], ['2027-02-29', false], ['2000-01-01', true],
      ['1999-12-31', false], ['2099-12-31', true], ['2100-01-01', false], ['2027-13-01', false], ['2027-00-10', false],
      ['2027-04-31', false], ['2027-4-1', false], ['2027-04-01T00:00:00Z', false],
    ];
    for (const [value, ok] of planDates) expect(PlanDate.safeParse(value).success, value).toBe(ok);

    // Timestamp round-trips ISO-8601 UTC with milliseconds (DM-013)
    const stamps = ['2026-12-04T15:04:05.123Z', '2000-01-01T00:00:00.000Z', '2099-12-31T23:59:59.999Z', '2027-02-28T12:00:00.001Z',
      '2028-02-29T00:00:00.000Z', '2026-07-01T09:30:15.500Z', '2026-12-05T00:00:00.000Z', '2030-06-15T18:45:00.010Z'];
    for (const iso of stamps) {
      const stored = Timestamp.parse(iso);
      expect(stored).toBeInstanceOf(Date);
      expect(z.encode(Timestamp, stored)).toBe(iso);
    }
    for (const bad of ['2026-12-04', '2026-12-04T15:04:05Z', '2026-12-04T15:04:05.123+01:00', '2026-02-30T00:00:00.000Z', 'nope', '2026-12-04 15:04:05.123Z']) {
      expect(Timestamp.safeParse(bad).success, bad).toBe(false);
    }

    // text and md limits reject without truncating (DM-015); length counts code points
    const limit = text(5);
    const limitCases: [string, boolean][] = [
      ['abcde', true], ['abcdef', false], ['  abcde  ', true], ['', true], ['ééééé', true], ['éééééé', false],
      ['😀😀😀😀😀', true], ['😀😀😀😀😀😀', false], ['a\u0000b', false], ['a\nb', false], ['a\tb', false],
    ];
    for (const [value, ok] of limitCases) expect(limit.safeParse(value).success, JSON.stringify(value)).toBe(ok);
    expect(limit.parse('  abc  ')).toBe('abc'); // trimmed
    expect(limit.parse('é')).toBe('é'); // NFC
    const over = limit.safeParse('abcdef');
    expect(over.success).toBe(false);
    expect(issueCodes(over)).toContain('value.too_long'); // never truncated: no value comes back
    const markdown = md(8);
    const mdCases: [string, boolean][] = [
      ['12345678', true], ['123456789', false], ['a\nb\tc', true], ['a\u0007b', false], ['line one\nline two', false], ['12345678  ', true],
      ['😀😀😀😀😀😀😀😀', true], ['😀😀😀😀😀😀😀😀😀', false],
    ];
    for (const [value, ok] of mdCases) expect(markdown.safeParse(value).success, JSON.stringify(value)).toBe(ok);
    expect(md(40).parse('  keep leading\nand tabs\t  ')).toBe('  keep leading\nand tabs');
    expect(Name.safeParse('x'.repeat(120)).success).toBe(true);
    expect(Name.safeParse('x'.repeat(121)).success).toBe(false);
    expect(Line.safeParse('x'.repeat(501)).success).toBe(false);
    expect(Md.safeParse('x'.repeat(20_001)).success).toBe(false);

    // precision: rejected with value.precision_exceeded, never rounded on input (DM-019)
    const two = n(2);
    const precisionCases: [unknown, boolean][] = [
      [1.25, true], [1.255, false], [0.1, true], [0.005, false], [100, true], [-3.14, true], [-3.141, false], [1e-7, false],
      [12345.67, true], [Number.NaN, false], [Number.POSITIVE_INFINITY, false], ['1.5', false],
    ];
    for (const [value, ok] of precisionCases) expect(two.safeParse(value).success, String(value)).toBe(ok);
    expect(issueCodes(two.safeParse(1.255))).toEqual(['value.precision_exceeded']);
    expect(decimalPlaces(1.255)).toBe(3);
    expect(decimalPlaces(1e-7)).toBe(7);
    expect(decimalPlaces(120)).toBe(0);

    // output rounding: half away from zero at the declared decimals (V2)
    const rounding: [number, number, number][] = [
      [1.005, 2, 1.01], [2.5, 0, 3], [-2.5, 0, -3], [0.125, 2, 0.13], [-0.125, 2, -0.13], [1.4999, 0, 1], [7.45, 1, 7.5],
      [-7.45, 1, -7.5], [0, 2, 0], [123.456, 1, 123.5], [0.0049, 2, 0], [1e-9, 3, 0],
    ];
    for (const [value, dp, expected] of rounding) expect(roundHalfAwayFromZero(value, dp), `${value}@${dp}`).toBe(expected);
  });
});
