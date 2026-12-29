// In-repo ESLint plugin `pp` (QA-122, P00-AC-12). One rule per requirement named in its comment.

// ---- CV-04: no `new Date(` on plan-date values ---------------------------------------------------------------
const PLAN_DATE_NAME = /^(date|from|to|deadline|asOf|today)$|(Date|On|AsOf|NeededBy)$/;
const PLAN_DATE_LITERAL = /^\d{4}-\d{2}-\d{2}$/;

function argumentName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') return node.property.name;
  return null;
}

const noNewDatePlanDate = {
  meta: { type: 'problem', schema: [], messages: { planDate: 'Do not build a Date from a plan date (CV-04); use the date helpers.' } },
  create(context) {
    return {
      NewExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'Date' || node.arguments.length === 0) return;
        const [arg] = node.arguments;
        const name = argumentName(arg);
        const isLiteral = arg.type === 'Literal' && typeof arg.value === 'string' && PLAN_DATE_LITERAL.test(arg.value);
        if (isLiteral || (name !== null && PLAN_DATE_NAME.test(name))) context.report({ node, messageId: 'planDate' });
      },
    };
  },
};

// ---- UI-062: data-testid pattern -----------------------------------------------------------------------------
const AREAS =
  'shell nav filter palette search auth home roadmap projects project load person deps quarters goals team inbox reports settings toast dialog impact explain reason shortcut history draft whatif state'.split(' ');
const TESTID = new RegExp(`^(${AREAS.join('|')})-[a-z][a-z0-9]*(-[A-Za-z0-9_]+)*$`);

function staticPrefix(value) {
  if (value.type === 'Literal' && typeof value.value === 'string') return { text: value.value, complete: true };
  if (value.type === 'JSXExpressionContainer') return staticPrefix(value.expression);
  if (value.type === 'TemplateLiteral') {
    const first = value.quasis[0]?.value.cooked ?? '';
    return { text: first, complete: value.expressions.length === 0 };
  }
  return null;
}

const testidPattern = {
  meta: { type: 'problem', schema: [], messages: { bad: 'data-testid "{{id}}" does not follow <area>-<element>[-<id>] (UI-062).' } },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'data-testid' || !node.value) return;
        const prefix = staticPrefix(node.value);
        if (!prefix) return;
        const ok = prefix.complete ? TESTID.test(prefix.text) : new RegExp(`^(${AREAS.join('|')})-[a-z]`).test(prefix.text);
        if (!ok) context.report({ node, messageId: 'bad', data: { id: prefix.text } });
      },
    };
  },
};

// ---- QA-003 / QA-140: banned test constructs -----------------------------------------------------------------
const TEST_OBJECTS = new Set(['test', 'it', 'describe', 'suite']);
const BANNED_MEMBERS = new Set(['only', 'skip', 'fixme', 'todo']);

const bannedTestConstructs = {
  meta: { type: 'problem', schema: [], messages: { banned: 'Banned test construct: {{what}} (QA-003, QA-140, GR-11).' } },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.computed || node.object.type !== 'Identifier' || node.property.type !== 'Identifier') return;
        if (TEST_OBJECTS.has(node.object.name) && BANNED_MEMBERS.has(node.property.name)) {
          context.report({ node, messageId: 'banned', data: { what: `${node.object.name}.${node.property.name}` } });
        }
        if (node.property.name === 'waitForTimeout') context.report({ node, messageId: 'banned', data: { what: 'waitForTimeout' } });
      },
      Property(node) {
        const key = node.key.type === 'Identifier' ? node.key.name : node.key.type === 'Literal' ? String(node.key.value) : null;
        if ((key === 'retries' || key === 'retry') && !(node.value.type === 'Literal' && node.value.value === 0)) {
          context.report({ node, messageId: 'banned', data: { what: `${key} other than 0` } });
        }
      },
    };
  },
};

// ---- SEC-630 (f), GR-13: the API opens no connection of its own (OWN-D158) ------------------------------------
// The one client the application has is the MongoDB driver. Banned: every module that opens a socket, resolves a name or
// starts another process or thread that could; the HTTP client libraries; the global clients, called or passed on as a
// value; and the ways round an import (`createRequire`, `process.getBuiltinModule`, `process.binding`, a module name that is
// computed). A type-only import runs nothing and passes. The runtime half is apps/api/test/security/no-outbound.test.ts.
const OUTBOUND_BUILTINS = new Set(['http', 'https', 'http2', 'net', 'tls', 'dns', 'dgram', 'child_process', 'cluster', 'worker_threads', 'inspector', 'module', 'vm', 'wasi']);
const OUTBOUND_LIBRARIES = new Set(['undici', 'axios', 'node-fetch', 'got', 'ky', 'superagent', 'needle', 'cross-fetch', 'request', 'ofetch', 'ws', 'nodemailer', 'socket.io-client', 'eventsource']);
const OUTBOUND_GLOBALS = new Set(['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']);
const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window', 'self']);
const MODULE_ESCAPES = new Set(['getBuiltinModule', 'binding', 'dlopen']);

const opensConnections = (source) => {
  const name = source.replace(/^node:/, '');
  const [root] = name.split('/');
  return OUTBOUND_BUILTINS.has(root) || OUTBOUND_LIBRARIES.has(root);
};
const keyOf = (node, computed) => (!computed && node.type === 'Identifier' ? node.name : node.type === 'Literal' ? String(node.value) : null);

const noHttpClient = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      http: 'HTTP client "{{name}}" is banned in apps/api: the application makes no outbound call (SEC-630 f, GR-13).',
      computed: 'A module name that is computed hides what is loaded (SEC-630 f, GR-13).',
    },
  },
  create(context) {
    const report = (node, name) => context.report({ node, messageId: 'http', data: { name } });
    const check = (node, source) => {
      if (typeof source === 'string' && opensConnections(source)) report(node, source);
    };
    const typeOnly = (node) => node.importKind === 'type' || node.exportKind === 'type';
    const load = (node, argument) => {
      if (argument?.type === 'Literal') check(node, argument.value);
      else context.report({ node, messageId: 'computed' });
    };
    return {
      ImportDeclaration: (node) => { if (!typeOnly(node)) check(node, node.source.value); },
      ExportNamedDeclaration: (node) => { if (node.source && !typeOnly(node)) check(node, node.source.value); },
      ExportAllDeclaration: (node) => { if (!typeOnly(node)) check(node, node.source.value); },
      ImportExpression: (node) => load(node, node.source),
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') load(node, node.arguments[0]);
      },
      MemberExpression(node) {
        const key = keyOf(node.property, node.computed);
        if (key === null || node.object.type !== 'Identifier') return;
        if (GLOBAL_OBJECTS.has(node.object.name) && OUTBOUND_GLOBALS.has(key)) report(node, key);
        if (node.object.name === 'process' && MODULE_ESCAPES.has(key)) report(node, `process.${key}`);
      },
      VariableDeclarator(node) {
        if (node.id.type !== 'ObjectPattern' || node.init?.type !== 'Identifier') return;
        for (const property of node.id.properties) {
          if (property.type !== 'Property') continue;
          const key = keyOf(property.key, property.computed);
          if (GLOBAL_OBJECTS.has(node.init.name) && OUTBOUND_GLOBALS.has(key)) report(property, key);
          if (node.init.name === 'process' && MODULE_ESCAPES.has(key)) report(property, `process.${key}`);
        }
      },
      // the globals themselves, wherever they are named: a call, an argument, an assignment
      'Program:exit'() {
        const scope = context.sourceCode.scopeManager.globalScope;
        const declared = [...scope.variables].filter((variable) => variable.defs.length === 0).flatMap((variable) => variable.references);
        for (const reference of new Set([...declared, ...scope.through])) {
          if (OUTBOUND_GLOBALS.has(reference.identifier.name) && reference.isValueReference !== false) report(reference.identifier, reference.identifier.name);
        }
      },
    };
  },
};

export default {
  meta: { name: 'eslint-plugin-pp' },
  rules: {
    'no-new-date-plan-date': noNewDatePlanDate,
    'testid-pattern': testidPattern,
    'no-banned-test-constructs': bannedTestConstructs,
    'no-http-client': noHttpClient,
  },
};
