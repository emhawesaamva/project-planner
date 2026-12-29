// OWN-D28 (2026-12-16) [unit]: every date a person reads is M/D/YY, one function does it, and server-written text is rewritten at display time.
import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatMonth, dayTitle, formatSpan, serverText, weekdayDate } from './dates.ts';

describe('OWN-D28 [unit] the date formatter', () => {
  it('writes month and day without leading zeros and a two-digit year', () => {
    expect(formatDate('2027-02-05')).toBe('2/5/27');
    expect(formatDate('2026-12-16')).toBe('12/16/26');
    expect(formatDate('2027-01-01')).toBe('1/1/27');
    expect(formatDate('2026-10-09')).toBe('10/9/26');
  });
  it('keeps December, the turn of the year and a year such as 2030 right', () => {
    expect(formatDate('2026-12-31')).toBe('12/31/26');
    expect(formatDate('2027-01-04')).toBe('1/4/27');
    expect(formatDate('2030-06-07')).toBe('6/7/30');
    expect(formatDate('2099-12-31')).toBe('12/31/99');
    expect(formatDate('2000-01-01')).toBe('1/1/00');
  });
  it('gives back what is not a plan day, and a month as it is', () => {
    expect(formatDate('2027-02')).toBe('Feb 2027'); // OWN-D30
    expect(formatDate('2026-12')).toBe('Dec 2026');
    expect(formatMonth('2027-01')).toBe('Jan 2027');
    expect(formatMonth('2027-13')).toBe('2027-13');
    expect(formatMonth('2027-00')).toBe('2027-00');
    expect(formatDate('2027-2')).toBe('2027-2');
    expect(formatDate('')).toBe('');
    expect(formatDate('soon')).toBe('soon');
    expect(formatDate('2027-02-221')).toBe('2027-02-221');
  });
  it('a span is two dates, and a one-day span is one date', () => {
    expect(formatSpan('2027-02-01', '2027-02-12')).toBe('2/1/27 to 2/12/27');
    expect(formatSpan('2026-12-21', '2027-01-04')).toBe('12/21/26 to 1/4/27');
    expect(formatSpan('2027-02-22', '2027-02-22')).toBe('2/22/27');
  });
  it('a weekday comes first and is the engine\'s', () => {
    expect(weekdayDate('2027-02-22')).toBe('Mon 2/22/27');
    expect(weekdayDate('2026-12-16')).toBe('Wed 12/16/26');
    expect(weekdayDate('2030-06-07')).toBe('Fri 6/7/30');
  });
  it('OWN-D99 a day of a calendar or a timeline says its weekday and date, and on a holiday the holiday', () => {
    expect(dayTitle('2026-12-24')).toBe('Thu 12/24/26');
    expect(dayTitle('2026-12-25')).toBe('Fri 12/25/26 · Christmas Day');
  });
  it('a date-time keeps its time part', () => {
    expect(formatDateTime('2027-02-22T09:30:00Z')).toBe('2/22/27T09:30:00Z');
    expect(formatDateTime('2026-12-01T00:00:00.000Z')).toBe('12/1/26T00:00:00.000Z');
  });
});

describe('OWN-D28 [unit] server-written text', () => {
  it('rewrites every day token and nothing else', () => {
    expect(serverText('Milestone 2 is dated 2027-02-22, after the deadline 2027-03-01.')).toBe('Milestone 2 is dated 2/22/27, after the deadline 3/1/27.');
    expect(serverText('(2026-12-16)')).toBe('(12/16/26)');
    expect(serverText('window 2026-12-21 to 2027-01-04')).toBe('window 12/21/26 to 1/4/27');
    expect(serverText('No dates here: 1.25 days, 10%, milestone 3')).toBe('No dates here: 1.25 days, 10%, milestone 3');
  });
  it('leaves ids, longer numbers and impossible months or days alone', () => {
    expect(serverText('2027-02-221')).toBe('2027-02-221');
    expect(serverText('12027-02-22')).toBe('12027-02-22');
    expect(serverText('id-2027-02-22')).toBe('id-2027-02-22');
    expect(serverText('prj_2027-02-22')).toBe('prj_2027-02-22');
    expect(serverText('2027-02-22-04')).toBe('2027-02-22-04');
    expect(serverText('2027-13-01 and 2027-02-32 and 2027-00-10')).toBe('2027-13-01 and 2027-02-32 and 2027-00-10');
    expect(serverText('1.25')).toBe('1.25');
    expect(serverText('')).toBe('');
  });
  it('does not touch a month', () => {
    expect(serverText('in 2027-02 the work starts')).toBe('in 2027-02 the work starts');
  });
});
