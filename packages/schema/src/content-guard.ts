// SEC-423: `scanText` is a pure function (no I/O, no logging, no globals, deterministic). The rules are the constants of
// the specification; every pattern is linear-time. Normalisation is NFKC, then U+200B-U+200D and U+FEFF removed, with an
// index map so `originalStart`/`originalEnd` cover exactly the input characters that produced a match. The matched text is
// never returned. NFKC is applied one code point at a time so each normalised unit has one source span; sequences that
// compose only across code points (a letter plus a combining mark) are therefore not recomposed, which no rule needs.
export type ScanRule =
  | 'pp_token' | 'private_key' | 'jwt' | 'aws_access_key' | 'connection_string' | 'ssn_shaped' | 'card_number'
  | 'possible_pay_figure' | 'possible_dob';

export interface ScanFinding {
  rule: ScanRule;
  severity: 'reject' | 'warn';
  /** 0-based occurrence number of this rule in the text. */
  index: number;
  /** Offsets in the normalised text. */
  start: number;
  end: number;
  /** The same span as UTF-16 offsets in the ORIGINAL input (what callers redact by). */
  originalStart: number;
  originalEnd: number;
}

/** OWN-D160 (SEC-630 g): the prefixes of the application's own tokens, the one place that spells them for whoever looks for one in a text. */
export const TOKEN_PREFIX = 'pp_';

const RE = {
  pp_token: new RegExp(`${TOKEN_PREFIX}[A-Za-z0-9_-]{32,}`, 'g'),
  // Built from two parts so this file itself is not a PEM-block finding of the repository secret scan (SEC-651).
  private_key: new RegExp(`${'-----BEGIN'} [A-Z ]*PRIVATE KEY${'-----'}`, 'g'),
  jwt: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  aws_access_key: /\bAKIA[0-9A-Z]{16}\b/g,
  connection_string: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/]+:[^\s@/]+@/gi,
  ssn_shaped: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
  card_candidate: /\b\d(?:[ -]?\d){12,18}\b/g,
  pay_keyword: /\b(?:salary|bonus|raise|merit|compensation|pay rate|hourly rate)\b/gi,
  pay_amount: /[$€£]\s?\d[\d,]*(?:\.\d+)?(?:\s?[kKmM]\b)?|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s?[kK]\b/,
  dob: /\b(?:dob|date of birth|born)\b[^\n]{0,20}?(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4})/gi,
} as const;

const REJECT_RULES = ['pp_token', 'private_key', 'jwt', 'aws_access_key', 'connection_string', 'ssn_shaped'] as const;

const isIgnorable = (code: number): boolean => (code >= 0x200b && code <= 0x200d) || code === 0xfeff;

interface Normalised {
  text: string;
  /** For each UTF-16 unit of `text`, the span of the input it came from. */
  from: number[];
  to: number[];
}

function normalise(input: string): Normalised {
  let text = '';
  const from: number[] = [];
  const to: number[] = [];
  let offset = 0;
  for (const char of input) {
    const next = offset + char.length;
    if (!isIgnorable(char.codePointAt(0) ?? 0)) {
      const unit = char.normalize('NFKC');
      for (const part of unit) {
        for (let i = 0; i < part.length; i += 1) {
          from.push(offset);
          to.push(next);
        }
        text += part;
      }
    }
    offset = next;
  }
  return { text, from, to };
}

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

const PAY_WINDOW = 40;

export function scanText(input: string): ScanFinding[] {
  if (input === '') return [];
  const { text, from, to } = normalise(input);
  const raw: { rule: ScanRule; severity: 'reject' | 'warn'; start: number; end: number }[] = [];
  for (const rule of REJECT_RULES) {
    for (const match of text.matchAll(RE[rule])) raw.push({ rule, severity: 'reject', start: match.index, end: match.index + match[0].length });
  }
  for (const match of text.matchAll(RE.card_candidate)) {
    const digits = match[0].replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) raw.push({ rule: 'card_number', severity: 'reject', start: match.index, end: match.index + match[0].length });
  }
  for (const match of text.matchAll(RE.pay_keyword)) {
    const start = match.index;
    const end = start + match[0].length;
    if (RE.pay_amount.test(text.slice(Math.max(0, start - PAY_WINDOW), end + PAY_WINDOW))) raw.push({ rule: 'possible_pay_figure', severity: 'warn', start, end });
  }
  for (const match of text.matchAll(RE.dob)) raw.push({ rule: 'possible_dob', severity: 'warn', start: match.index, end: match.index + match[0].length });
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const counts = new Map<ScanRule, number>();
  return raw.map((finding) => {
    const index = counts.get(finding.rule) ?? 0;
    counts.set(finding.rule, index + 1);
    return { ...finding, index, originalStart: from[finding.start] ?? 0, originalEnd: to[finding.end - 1] ?? input.length };
  });
}
