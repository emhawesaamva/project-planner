// SEC-630 (a), SEC-101 (OWN-D160): a read of a collection that can reference a project happens only where the caller's
// `AccessContext` is at hand. ESLint sees one file and no types, so this is a check over the TypeScript program:
//   - the collections are read off the stored schemas: `projects`, and every collection whose schema has a `prj_` id in it, at any depth;
//   - every call that reads documents through a `Collection` of the driver is looked at, whatever the variable is called; its name is read
//     off the `collection(...)` it came from, and one that cannot be read there (computed, or passed in) counts as one that references a project;
//   - one of the functions around the call takes an `AccessContext`, or an object that carries one as its `access` member
//     (`OpContext`, `RefContext`, `CheckArgs`, `WorkingSet`).
// A handle made in a factory (`const tasks = db.collection('tasks')`) is no read: what is read through it is judged where it is read.
import ts from 'typescript';
import { dirname, relative, resolve } from 'node:path';

/** @param {string} tsconfig @returns {ts.Program} */
export function programOf(tsconfig) {
  const read = ts.readConfigFile(tsconfig, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(tsconfig));
  return ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
}

/** The driver's calls that return documents, or facts about them. */
const READS = new Set(['find', 'findOne', 'aggregate', 'distinct', 'countDocuments', 'estimatedDocumentCount', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'watch']);

const named = (type, name) => type.aliasSymbol?.name === name || type.symbol?.name === name;

/** The type itself, or one of its parts, is `AccessContext` or has it as `access`. */
function carriesAccess(checker, type, at) {
  const parts = type.isUnionOrIntersection() ? [type, ...type.types] : [type];
  return parts.some((part) => {
    if (named(part, 'AccessContext')) return true;
    const member = part.getProperty('access');
    if (!member) return false;
    const held = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(member, at));
    return named(held, 'AccessContext');
  });
}

/** The string literals a type can be, or null when it is not a closed list of them. */
function literals(type) {
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => part.isStringLiteral()) ? parts.map((part) => part.value) : null;
}

/**
 * @param {ts.Program} program
 * @param {{ include: (path: string) => boolean, harmless: ReadonlySet<string>, root: string }} options
 * @returns {{ checked: number, problems: { file: string, line: number, fn: string, collection: string }[] }}
 */
export function checkAccessContext(program, { include, harmless, root }) {
  const checker = program.getTypeChecker();
  const problems = [];
  let checked = 0;
  for (const source of program.getSourceFiles()) {
    const file = relative(root, resolve(source.fileName)).split('\\').join('/');
    if (source.isDeclarationFile || !include(file)) continue;
    /** @param {ts.Node} node @param {ts.SignatureDeclaration[]} around */
    const visit = (node, around) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && READS.has(node.expression.name.text) && isCollection(checker, node.expression.expression)) {
        const names = collectionNames(checker, node.expression.expression);
        if (names === null || names.some((name) => !harmless.has(name))) {
          checked += 1;
          const ok = around.some((fn) => fn.parameters.some((parameter) => carriesAccess(checker, checker.getNonNullableType(checker.getTypeAtLocation(parameter)), parameter)));
          if (!ok) problems.push({ file, line: source.getLineAndCharacterOfPosition(node.expression.name.getStart()).line + 1, fn: nameOf(around.at(-1)), collection: names?.join('|') ?? 'computed' });
        }
      }
      ts.forEachChild(node, (child) => visit(child, ts.isFunctionLike(node) ? [...around, node] : around));
    };
    visit(source, []);
  }
  return { checked, problems };
}

const isCollection = (checker, expression) => named(checker.getNonNullableType(checker.getTypeAtLocation(expression)), 'Collection');

/** The names a collection expression can stand for: from the `collection(...)` call itself, or from the constant that holds it; null when unknown. */
function collectionNames(checker, expression) {
  let at = expression;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at)) at = at.expression;
  if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && at.expression.name.text === 'collection') return at.arguments[0] ? literals(checker.getTypeAtLocation(at.arguments[0])) : null;
  if (ts.isIdentifier(at)) {
    const declaration = checker.getSymbolAtLocation(at)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0) return collectionNames(checker, declaration.initializer);
  }
  return null;
}

function nameOf(fn) {
  if (!fn) return '(module)';
  if (fn.name) return fn.name.getText();
  const parent = fn.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) return parent.name.getText();
  return `(function in ${nameOf(findFunction(parent))})`;
}
const findFunction = (node) => {
  let at = node;
  while (at && !ts.isFunctionLike(at)) at = at.parent;
  return at;
};
