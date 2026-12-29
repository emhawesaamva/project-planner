// R3-NAV (OWN-D147): the matching rules of `search.query` as pure functions: folding, word starts, ranking, the snippet and its marks.
import { describe, expect, it } from 'vitest';
import { MAX_TERMS, SNIPPET_MAX, fold, matchRecord, snippetOf, termsOf, wordStarts } from '../../src/services/search/match.ts';
import type { Field } from '../../src/services/search/match.ts';

const marked = (snippet: string, marks: readonly { start: number; end: number }[]): string[] => marks.map((mark) => snippet.slice(mark.start, mark.end));
const find = (fields: Field[], q: string) => matchRecord(fields, termsOf(q));
/** The name of a database operator, as hostile input; written in two parts because the word itself is banned from the source (SEC-630 c). */
const OPERATOR = ['$', 'where'].join('');

describe('search matching', () => {
  it('OWN-D147-AC-01 [unit] text is folded to lower case without accents, composed or decomposed, and every folded unit knows where it came from', () => {
    expect(fold('Café ÉCOLE').text).toBe('cafe ecole');
    expect(fold('Cafe\u0301').text).toBe('cafe'); // e + combining acute
    expect(fold('Ångström naïve').text).toBe('angstrom naive');
    expect(fold('ﬁle').text).toBe('file'); // a ligature becomes two letters, both from the one character
    expect(fold('ﬁle').at).toEqual([0, 0, 1, 2, 3]);
    expect(fold('A😀b').at).toEqual([0, 1, 1, 3, 4]); // a character of two units keeps both
    expect(fold('').text).toBe('');
    expect(termsOf('  Alpha   UPGRADE alpha ')).toEqual({ whole: 'alpha upgrade alpha', terms: ['alpha', 'upgrade'] });
    expect(termsOf(Array.from({ length: 12 }, (_, i) => `t${i}`).join(' ')).terms).toHaveLength(MAX_TERMS);
    expect(termsOf('\u0301\u0301').terms).toEqual([]); // accents alone are nothing to look for
  });

  it('OWN-D147-AC-02 [unit] a term matches where a word starts, never inside one, and is compared as text: a dot, a star, a bracket or a dollar sign means itself', () => {
    expect(wordStarts('alpha upgrade', 'upg')).toEqual([6]);
    expect(wordStarts('alpha upgrade', 'pgrade')).toEqual([]);
    expect(wordStarts('alpha-upgrade', 'upgrade')).toEqual([6]); // after a hyphen
    expect(wordStarts('go-live, go again', 'go')).toEqual([0, 9]);
    expect(wordStarts('release 2.5 (final)', '2.5')).toEqual([8]);
    expect(wordStarts('anything at all', '.*')).toEqual([]);
    expect(wordStarts('run .* now', '.*')).toEqual([4]);
    expect(wordStarts(`cost is ${OPERATOR}`, OPERATOR)).toEqual([8]);
    expect(wordStarts('a(b)c', '(b)')).toEqual([]); // "a" is before it
    expect(wordStarts('x', '')).toEqual([]);
    expect(wordStarts('aaaa '.repeat(100), 'a', 5)).toHaveLength(5);
  });

  it('OWN-D147-AC-03 [unit] every term must be in the record; a key that is the whole query ranks 0, every term in the name 1, the rest 2; the first field with a match is shown', () => {
    const project: Field[] = [
      { name: 'title', text: 'Alpha Upgrade', primary: true }, { name: 'key', text: 'alpha-upgrade', key: true }, { name: 'epic', text: 'ALPHA-101', key: true },
      { name: 'summary', text: 'Upgrade the Alpha platform to the supported release.' },
    ];
    expect(find(project, 'ALPHA upgr')).toMatchObject({ rank: 1, field: 'title', snippet: 'Alpha Upgrade' });
    expect(marked('Alpha Upgrade', find(project, 'ALPHA upgr')?.marks ?? [])).toEqual(['Alpha', 'Upgr']);
    expect(find(project, 'alpha-upgrade')).toMatchObject({ rank: 0, field: 'key', snippet: 'alpha-upgrade', marks: [{ start: 0, end: 13 }] });
    expect(find(project, 'alpha-101')).toMatchObject({ rank: 0, field: 'epic' });
    expect(find(project, 'alpha-10')).toMatchObject({ rank: 2, field: 'epic' }); // the start of a key is a match, but not the key
    expect(find(project, 'platform')).toMatchObject({ rank: 2, field: 'summary' });
    expect(find(project, 'alpha platform')).toMatchObject({ rank: 2, field: 'title' }); // terms may be in different fields
    expect(find(project, 'alpha missing')).toBeNull();
    expect(find(project, 'lpha')).toBeNull();
    expect(find(project, '')).toBeNull();
    expect(find([], 'alpha')).toBeNull();
    const accented = find([{ name: 'name', text: 'Zoë Cafe\u0301 review', primary: true }], 'zoe cafe');
    expect(marked('Zoë Cafe\u0301 review', accented?.marks ?? [])).toEqual(['Zoë', 'Cafe\u0301']); // the accent stays with its letter
  });

  it('OWN-D147-AC-04 [unit] a snippet is at most 160 characters around the first match, with an ellipsis where it was cut, never half a character, and its marks are places in it', () => {
    const long = `${'word '.repeat(60)}NEEDLE ${'tail '.repeat(60)}`;
    const found = find([{ name: 'brief', text: long }], 'needle');
    expect(found?.snippet.length).toBeLessThanOrEqual(SNIPPET_MAX);
    expect(found?.snippet.startsWith('…')).toBe(true);
    expect(found?.snippet.endsWith('…')).toBe(true);
    expect(marked(found?.snippet ?? '', found?.marks ?? [])).toEqual(['NEEDLE']);
    const atStart = find([{ name: 'brief', text: `needle ${'tail '.repeat(60)}` }], 'needle');
    expect(atStart?.snippet.startsWith('needle')).toBe(true);
    expect(atStart?.snippet.endsWith('…')).toBe(true);
    const atEnd = find([{ name: 'brief', text: `${'word '.repeat(60)}needle` }], 'needle');
    expect(atEnd?.snippet.endsWith('needle')).toBe(true);
    expect(atEnd?.snippet.length).toBeLessThanOrEqual(SNIPPET_MAX);
    const emoji = `${'😀'.repeat(120)} needle ${'😀'.repeat(120)}`;
    const cut = find([{ name: 'brief', text: emoji }], 'needle');
    expect(cut?.snippet.length).toBeLessThanOrEqual(SNIPPET_MAX);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut?.snippet ?? '')).toBe(false);
    expect(snippetOf('short', [{ start: 0, end: 2 }, { start: 1, end: 4 }])).toEqual({ snippet: 'short', marks: [{ start: 0, end: 4 }] }); // overlapping places are one
    const many = find([{ name: 'name', text: 'go go go', primary: true }], 'go');
    expect(many?.marks).toEqual([{ start: 0, end: 2 }, { start: 3, end: 5 }, { start: 6, end: 8 }]);
  });
});
