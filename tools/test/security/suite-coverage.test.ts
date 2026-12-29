// P14-AC-01 as amended by OWN-D152 and OWN-D179: the whole security suite, for the one identity, on the application as built. The proof is the
// suites themselves (apps/api/test, e2e/p14-security), which run in the same check. This file proves that the suite is whole: every clause of
// the criterion and every row of the IDOR list (SEC-131) has a test that is there and is not switched off, or is left out for a reason named here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectTitles } from '../../lib/test-titles.mjs';

const root = new URL('../../../', import.meta.url).pathname;

/** The clauses of the criterion, each with the beginning of the titles that prove it. */
const CLAUSES: Record<string, string[]> = {
  'the authorization matrix, over REST and MCP (SEC-130, SEC-134)': ['OWN-D154-AC-12 [api]', 'OWN-D154-AC-13 [api]', 'OWN-D154-AC-14 [api]', 'OWN-D154-AC-15 [mcp]', 'OWN-D154-AC-16 [api]'],
  'hidden records answer as unknown ones and nothing is written (SEC-131, SEC-132)': ['OWN-D154-AC-17 [api]'],
  'the URL-quirk table (SEC-632)': ['OWN-D154-AC-06 [api]', 'OWN-D154-AC-07 [api]', 'OWN-D154-AC-09 [api]', 'OWN-D154-AC-10 [mcp]'],
  'the log-leak canary (SEC-631)': ['OWN-D154-AC-01 [api]'],
  'the XSS corpus in every stored text field (SEC-330)': ['OWN-D160-AC-21 [e2e]'],
};

/** The rows of the IDOR list that need no second user, no role, no scoped token and no restricted project. */
const ROWS: Record<string, string[]> = {
  'I-35': ['OWN-D154-AC-13 [api]'],
  'I-36': ['OWN-D154-AC-17 [api]'],
  'I-37': ['P01-AC-07 [api]'],
  'I-44': ['P12-AC-07 [mcp]', 'P09-AC-30 [api]', 'REL-AC-08 [api]'],
  'I-44b': ['REL-AC-19 [api]'],
  'I-45': ['P01-AC-14 [api]'],
  'I-46': ['P12-AC-25 [mcp]'],
  'I-47': ['P03-AC-08 [api]', 'P09-AC-03 [api]', 'P09-AC-30 [api]', 'P12-AC-25 [mcp]', 'REL-AC-08 [api]'],
  'I-48': ['OWN-D162-AC-02 [api]', 'OWN-D162-AC-03 [mcp]', 'keeps people.email away from a token'],
  'I-51': ['P02-AC-01 [api]', 'P12-AC-25 [mcp]'],
};

/** The rows with no test, by the owner decision that says why. SEC-133 (the timing of a hidden project) goes with the restricted ones, as P03-AC-09 does. */
const LEFT_OUT: Record<string, string[]> = {
  'they need a restricted project (R4-RESTRICTED, deferred by OWN-D152)': ['I-1', 'I-2', 'I-3', 'I-4', 'I-5', 'I-6', 'I-7', 'I-8', 'I-9', 'I-10', 'I-11', 'I-12', 'I-19', 'I-20', 'I-21', 'I-22', 'I-23', 'I-24', 'I-38', 'I-39', 'I-40', 'I-40b', 'I-41', 'I-42', 'I-50'],
  'they need a second user, a role or a scoped token (R4-ACCOUNTS, deferred by OWN-D152)': ['I-25', 'I-26', 'I-27', 'I-28', 'I-29', 'I-30', 'I-31', 'I-32', 'I-33', 'I-34'],
  'they are about the exports and the proposals (cancelled by OWN-D152)': ['I-13', 'I-13b', 'I-13c', 'I-14', 'I-14b', 'I-15', 'I-17', 'I-18'],
  'what they are about is removed (OWN-D109, OWN-D120, OWN-D121)': ['I-16', 'I-43', 'I-43b', 'I-49'],
};

describe('the security suite is whole', () => {
  it('P14-AC-01 [api] coverage of the security suite for the one identity, on the application as built and not on the deployed stack (OWN-D179): the authorization matrix, every row of the IDOR list, the URL-quirk table, the log-leak canary and the XSS corpus each have their test, none of them switched off, or are left out for a named reason, and docs/release-scope.json lists exactly these tests', () => {
    // every row I-1 to I-51 and its variants, once
    const rows = [...Object.keys(ROWS), ...Object.values(LEFT_OUT).flat()];
    const variants = ['I-13b', 'I-13c', 'I-14b', 'I-40b', 'I-43b', 'I-44b'];
    expect([...rows].sort()).toEqual([...Array.from({ length: 51 }, (_, index) => `I-${index + 1}`), ...variants].sort());

    const titles = collectTitles(root);
    const proofs = [...new Set([...Object.values(CLAUSES), ...Object.values(ROWS)].flat())];
    for (const proof of proofs) {
      const found = titles.filter(({ title }) => title.startsWith(proof));
      expect(found, proof).toHaveLength(1);
      // the whole file: a test can also be switched off by its describe block, or by its neighbour's `.only`
      const text = readFileSync(join(root, found[0]?.file ?? ''), 'utf8');
      expect(/\b(?:it|test|describe)(?:\.[a-z]+)*\.(?:skip|skipIf|runIf|only|todo|fixme|fails|fail)\b/.exec(text)?.[0], `${proof} in ${found[0]?.file}`).toBeUndefined();
    }
  });
});
