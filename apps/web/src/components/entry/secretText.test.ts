// OWN-D126 (UI-908): what a typed secret is called, on which fields it is marked, and that no message repeats it. The samples are built from parts.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors.ts';
import { conflictInDialog, entryFailure } from './failure.ts';
import { secretError, secretErrors, secretWords } from './secretText.ts';

const dashes = '-'.repeat(5);
const SAMPLES: readonly [rule: string, text: string, label: string][] = [
  ['pp_token', ['pp', 'a'.repeat(40)].join('_'), 'an API token'],
  ['private_key', `${dashes}BEGIN PRIVATE KEY${dashes}`, 'a private key'],
  ['jwt', [`ey${'J'}${'a'.repeat(12)}`, 'b'.repeat(12), 'c'.repeat(12)].join('.'), 'a login token'],
  ['aws_access_key', ['AK', 'IA', 'A'.repeat(16)].join(''), 'a cloud access key'],
  ['connection_string', ['db', '://', 'user', ':', 'word', '@', 'host.test'].join(''), 'a connection string with a password'],
  ['ssn_shaped', ['123', '45', '6789'].join('-'), 'a number shaped like a Social Security number'],
  ['card_number', ['4111', '1111', '1111', '1111'].join(' '), 'a card number'],
];
const refusal = (errors: { path: string; code: string }[]) =>
  new ApiError(422, { code: 'sensitive_content', title: 'T', detail: 'Detail.', errors: errors.map((error) => ({ source: 'body' as const, message: 'The text contains something.', ...error })) } as never, null, null);

describe('text shaped like a secret (OWN-D126, UI-908)', () => {
  it('OWN-D126 [unit] each rule that refuses has its words, and they never hold the text', () => {
    for (const [rule, text, label] of SAMPLES) {
      expect(secretError(`Notes: ${text} end`), rule).toBe(`This text looks like ${label}. Remove it and save again.`);
      expect(secretWords(rule), rule).toBe(secretError(text));
      expect(secretError(text), rule).not.toContain(text);
    }
  });
  it('OWN-D126 [unit] ordinary text and the rules that only warn are not marked', () => {
    for (const text of ['', 'Fewer legacy systems by June 2027.', 'The bonus is $5,000', 'born 1/2/1980', 'Order 12345678']) expect(secretError(text), text).toBeNull();
    for (const rule of ['possible_pay_figure', 'possible_dob', 'other']) expect(secretWords(rule)).toBeNull();
  });
  it('OWN-D126 [unit] in a form only a field whose text was changed is marked: what was stored before is not sent', () => {
    const text = SAMPLES[5]?.[1] ?? '';
    expect(secretErrors(['name', 'description'], { name: 'QA', description: text }, { name: 'QA 2', description: text })).toEqual({});
    expect(secretErrors(['name', 'description'], { name: 'QA', description: '' }, { name: 'QA', description: text })).toEqual({ description: secretWords('ssn_shaped') });
  });
  it('OWN-D126 [unit] the 422 of the server is said in the same words at the field its path names, also a deeper one; with no such field above the form', () => {
    const words = { noun: 'project', action: 'save' as const, fields: ['outcome', 'title'] as const };
    expect(entryFailure(refusal([{ path: '/title', code: 'jwt' }, { path: '/closure/outcome', code: 'ssn_shaped' }]), words)).toMatchObject({ message: '', fields: { title: secretWords('jwt'), outcome: secretWords('ssn_shaped') } });
    expect(entryFailure(refusal([{ path: '/operations/0/data/title', code: 'card_number' }]), words).fields).toEqual({ title: secretWords('card_number') });
    expect(entryFailure(refusal([{ path: '/elsewhere', code: 'jwt' }]), words)).toMatchObject({ message: secretWords('jwt'), fields: {} });
  });
});

describe('a version conflict in a dialog (OWN-D126, UI-171)', () => {
  it('OWN-D126 [unit] the message says what the next press does; any other refusal is left as it is', () => {
    const conflict = { message: 'Someone changed this since you opened it.', fields: {}, conflict: true, current: null };
    expect(conflictInDialog(conflict, 'save').message).toBe('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    for (const [again, verb] of [['delete', 'Delete'], ['remove', 'Remove'], ['unpin', 'Unpin'], ['resolve', 'Resolve']] as const) expect(conflictInDialog(conflict, again).message).toContain(`${verb} again to `);
    const other = { ...conflict, message: 'No.', conflict: false };
    expect(conflictInDialog(other, 'save')).toBe(other);
  });
});
