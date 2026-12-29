// SEC-630 (g), SEC-423 (OWN-D160): the patterns of `scanText` live in one place, `packages/schema/src/content-guard.ts`; nobody keeps a
// copy, because a copy is not changed with the original. A copy need not be spelled alike, so it is known by what it does:
// an expression that finds a rule's sample in the middle of a sentence and does not find the near misses of that rule (the same
// characters in another shape) looks for that rule. An expression anchored at both ends judges one value, a setting for example, and
// finds nothing in a sentence; a general one (`/\d+/`, "any long word") finds the near misses too. Neither is a copy.
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const LONG = 'a-long-ordinary-name-that-is-no-secret-at-all_1';
/** Built from parts, so that this file holds nothing shaped like a secret. */
export const SAMPLES = {
  pp_token: { found: [`${'pp'}_${'Ab1_'.repeat(9)}`], near: ['pp_short', 'pp_', LONG, `x${'Ab1'.repeat(14)}`] },
  private_key: { found: [`-----${'BEGIN'} RSA PRIVATE ${'KEY'}-----`, `-----${'BEGIN'} PRIVATE ${'KEY'}-----`], near: ['----- BEGIN here -----', 'the private key', '-----'] },
  jwt: { found: [['ey' + 'JhbGciOiJIUzI1', 'eyJzdWIiOiIxMjM0', 'SflKxwRJSMeKKF2Q'].join('.')], near: ['eyJ.a.b', 'one.two.three', 'averylongword.averylongword.averylongword', LONG] },
  aws_access_key: { found: [`${'AK'}IA${'ABCD1234'.repeat(2)}`], near: ['AKIA', 'ABCD1234ABCD1234ABCD', 'akia-one'] },
  connection_string: { found: [`mongodb://${'user'}:${'word'}@db.example.test/x`, `postgres://${'user'}:${'word'}@db.example.test/x`], near: ['https://example.test/a?b=c', 'mailto:a@example.test', 'http://127.0.0.1:3000/x', 'mongodb://db.example.test/x'] },
  ssn_shaped: { found: [['123', '45', '6789'].join('-')], near: ['2026-12-28', '1234-56-789', '12-345-6789', '123-456-7890', '123456789'] },
  card_number: { found: [['4111', '1111', '1111', '1111'].join(' '), '4111'.padEnd(16, '1')], near: ['2026-12-28', '1234 5678', '12345678', '123-456-7890', 'abcd1234abcd1234'] },
  possible_pay_figure: { found: ['salary $90,000', 'bonus of 5k'], near: ['salary', 'bonus round', '$90,000', '5k'] },
  possible_dob: { found: ['dob 1990-02-03', 'born 3 Feb 1990', 'date of birth: 02/03/1990'], near: ['1990-02-03', 'born free', '3 Feb 1990', '02/03/1990'] },
};
/** Every letter and digit in ordinary words: an expression that finds something here is about no rule. */
const ORDINARY = 'see the plan now: The Quick Brown Fox Jumps Over The Lazy Dog 0 1 2 3 4 5 6 7 8 9, SPHINX OF BLACK QUARTZ JUDGE MY VOW';
const inText = (value) => `see ${value} now`;

/** The rule an expression looks for, or null. */
export function ruleOf(expression) {
  const finds = (text) => new RegExp(expression.source, expression.flags.replace(/[gy]/g, '')).test(text);
  for (const [rule, { found, near }] of Object.entries(SAMPLES)) {
    if (found.some((value) => finds(inText(value))) && !near.some((value) => finds(inText(value))) && !finds(ORDINARY)) return rule;
  }
  return null;
}

const literalText = (node) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null);

/** Every regular expression of a source file: the literals, and `RegExp('...')` with its text in place. */
export function expressionsIn(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const visit = (node) => {
    let found = null;
    if (ts.isRegularExpressionLiteral(node)) {
      const at = node.text.lastIndexOf('/');
      found = [node.text.slice(1, at), node.text.slice(at + 1)];
    } else if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression) && node.expression.text === 'RegExp') {
      const pattern = literalText(node.arguments?.[0]);
      if (pattern !== null) found = [pattern, literalText(node.arguments?.[1]) ?? ''];
    }
    if (found) out.push({ expression: new RegExp(found[0], found[1]), line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/**
 * @param {{ path: string, name: string }[]} files
 * @param {ReadonlySet<string>} [originals] the expressions of `content-guard.ts`, as they are spelled: one of them elsewhere is a copy whatever it finds
 *   alone (a pay keyword is only half a rule)
 */
export function scanCopies(files, originals = new Set()) {
  return files.flatMap(({ path, name }) => expressionsIn(readFileSync(path, 'utf8'), name).flatMap(({ expression, line }) => {
    const rule = ruleOf(expression) ?? (originals.has(expression.source) ? 'spelled as in content-guard.ts' : null);
    return rule ? [{ file: name, line, rule }] : [];
  }));
}
