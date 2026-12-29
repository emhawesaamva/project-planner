// SEC-630 (a) and (g) (OWN-D160): the two static checks that need more than one file, so they are tests and not lint rules. They read
// the whole source of the application, so new code is under them the day it is written. The rest of `P01-AC-26`
// is in apps/api/test/security; (b) to (f) are lint rules (P00-AC-12, OWN-D158-AC-16).
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COLLECTION_NAMES, TEST_ONLY_COLLECTIONS, VALIDATORS, buildValidator, scanText } from '@pp/schema';
import ts from 'typescript';
import { checkAccessContext, programOf } from '../../lib/access-context.mjs';
import { SAMPLES, expressionsIn, ruleOf, scanCopies } from '../../lib/scan-copies.mjs';

const root = new URL('../../../', import.meta.url).pathname;

/** The collections that can reference a project, read off the stored schemas: `projects`, and every one with a project id in it. */
const referencing = new Set<string>(['projects', ...Object.entries(VALIDATORS).filter(([, schema]) => JSON.stringify(buildValidator(schema)).includes('^prj_')).map(([name]) => name)]);
/** Declared, and with a stored schema that holds no project id. A collection without a schema is not harmless until it has one. */
const harmless = new Set<string>([...COLLECTION_NAMES.filter((name) => name in VALIDATORS && !referencing.has(name)), ...TEST_ONLY_COLLECTIONS]);

describe('SEC-630 (a): a read of project data has the caller at hand', () => {
  it('OWN-D160-AC-12 [unit] SEC-630 (a), SEC-101: every read of a collection that can reference a project, anywhere in the source of the API, is inside a function that takes the AccessContext, alone or as the access member of its context; the collections come from the stored schemas and a computed name counts as one', () => {
    for (const name of ['projects', 'milestones', 'tasks', 'waits', 'assignments', 'dependencies', 'attachments', 'events', 'auditLog', 'changeSets', 'changeFeed']) expect(referencing.has(name), name).toBe(true);
    for (const name of ['people', 'goals', 'groups', 'settings', 'users', 'sessions']) expect(harmless.has(name), name).toBe(true);
    const result = checkAccessContext(programOf(join(root, 'apps/api/tsconfig.json')), { root, harmless, include: (path: string) => path.startsWith('apps/api/src/') });
    expect(result.problems).toEqual([]);
    expect(result.checked).toBeGreaterThan(100);
  });

  it('OWN-D160-AC-13 [unit] SEC-630 (a): the check finds a read without the context through a handle, a cast, a computed name and a handle that was passed in, and lets through a read with it, a harmless collection and a handle that is only made', () => {
    const folder = mkdtempSync(join(tmpdir(), 'pp-access-'));
    try {
      writeFileSync(join(folder, 'sample.ts'), `
        class Collection { find(q: object) { return q; } findOne(q: object) { return q; } countDocuments(q: object) { return q; } }
        class Db { collection(name: string): Collection { void name; return new Collection(); } }
        interface AccessContext { userId: string }
        interface Ctx { access: AccessContext }
        export function bad1(db: Db) { return db.collection('projects').find({}); }
        export function factory(db: Db) { const tasks = db.collection('tasks'); const goals = db.collection('goals');
          return { bad2: () => tasks.findOne({}), good1: (ctx: Ctx) => { void ctx; return tasks.findOne({}); }, good2: () => goals.find({}) }; }
        export function bad3(db: Db, name: string) { return db.collection(name).countDocuments({}); }
        export function bad4(rows: Collection) { return rows.find({}); }
        export function bad5(db: Db) { return (db.collection('waits') as unknown as Collection).find({}); }
        export const good3 = (access: AccessContext, db: Db) => [1].map(() => db.collection('projects').find({}));
        export const good4 = ({ access, db }: Ctx & { db: Db }) => { void access; return db.collection('projects').find({}); };
      `);
      const program = ts.createProgram([join(folder, 'sample.ts')], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022 });
      const result = checkAccessContext(program, { root: folder, harmless, include: () => true });
      expect(result.problems.map((problem: { fn: string }) => problem.fn)).toEqual(['bad1', 'bad2', 'bad3', 'bad4', 'bad5']);
      expect(result.checked).toBe(8);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

const SOURCE = /^(?:apps\/[^/]+\/(?:src|cli|migrations)|packages\/[^/]+\/src)\//;
const GUARD = 'packages/schema/src/content-guard.ts';

describe('SEC-630 (g): the patterns of scanText are in one place', () => {
  it('OWN-D160-AC-14 [unit] SEC-630 (g), SEC-423: no source file of the application but content-guard.ts holds a regular expression that looks for what a rule of scanText looks for, or one spelled as one of its own', () => {
    const files = ['apps', 'packages'].flatMap((top) => readdirSync(join(root, top), { recursive: true, withFileTypes: true }).flatMap((entry) => {
      const path = join(entry.parentPath, entry.name);
      const name = path.slice(root.length);
      return entry.isFile() && /\.(ts|tsx|mts|js|mjs)$/.test(entry.name) && !name.includes('node_modules/') && SOURCE.test(name) ? [{ path, name }] : [];
    }));
    expect(files.length).toBeGreaterThan(200);
    const guard = files.find((file) => file.name === GUARD) as { path: string; name: string };
    const originals = new Set<string>(expressionsIn(ts.sys.readFile(guard.path) ?? '', guard.name).map((entry: { expression: RegExp }) => entry.expression.source));
    expect(originals.size).toBeGreaterThanOrEqual(6);
    // the check sees the originals themselves, so it would see a copy
    expect(new Set(scanCopies([guard], originals).map((hit: { rule: string }) => hit.rule)).size).toBeGreaterThanOrEqual(5);
    expect(scanCopies(files.filter((file) => file.name !== GUARD), originals)).toEqual([]);
  });

  it('OWN-D160-AC-15 [unit] SEC-630 (g): the samples are those of scanText itself, for every one of its rules, and a copy is known by what it finds: a respelled one is found, a check of one whole value and a general expression are not', () => {
    for (const [rule, { found, near }] of Object.entries(SAMPLES) as [string, { found: string[]; near: string[] }][]) {
      for (const value of found) expect(scanText(`see ${value} now`).map((finding) => finding.rule), rule).toEqual([rule]);
      for (const value of near) expect(scanText(`see ${value} now`), `${rule}: ${value}`).toEqual([]);
    }
    const guarded = expressionsIn(ts.sys.readFile(join(root, GUARD)) ?? '', GUARD) as { expression: RegExp }[];
    expect(guarded.length).toBeGreaterThan(5);
    // every rule of the type has a sample
    const rules = /export type ScanRule =([^;]+);/.exec(ts.sys.readFile(join(root, GUARD)) ?? '')?.[1]?.match(/'([a-z_]+)'/g)?.map((name) => name.slice(1, -1)) ?? [];
    expect(Object.keys(SAMPLES).sort()).toEqual([...rules].sort());
    expect(ruleOf(/(?<!\d)[0-9]{3}-[0-9]{2}-[0-9]{4}(?!\d)/)).toBe('ssn_shaped');
    expect(ruleOf(/eyJ\w{8,}\.\w+\.\w+/)).toBe('jwt');
    expect(ruleOf(/^pp_[A-Za-z0-9_-]{32,}$/)).toBeNull();
    expect(ruleOf(/[A-Za-z0-9_-]{16,}/)).toBeNull();
    expect(ruleOf(/\d+/)).toBeNull();
    const text = "const a = new RegExp('AKIA[0-9A-Z]{16}', 'g'); const b = /x/;";
    expect(expressionsIn(text, 'x.ts').map((entry: { expression: RegExp }) => ruleOf(entry.expression))).toEqual(['aws_access_key', null]);
  });
});

describe('SEC-300, SEC-301: a raw request has one reader', () => {
  it('OWN-D160-AC-18 [unit] SEC-300, SEC-301: only the HTTP adapter, the MCP adapter and the test-only marker route read the body, query, path or headers of a request; no service, repository, entity or registry file takes a request object', () => {
    const from = join(root, 'apps/api/src');
    const files = readdirSync(from, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.ts')).map((entry) => join(entry.parentPath, entry.name));
    const readers = files.filter((path) => /(?<![.\w])(?:request|req)\.(?:body|query|params|headers|raw)\b|\bFastifyRequest\b/.test(ts.sys.readFile(path) ?? '')).map((path) => path.slice(from.length + 1)).sort();
    expect(readers.filter((path) => !path.startsWith('http/') && !['app.ts', 'mcp/adapter.ts'].includes(path))).toEqual([]);
    expect(readers).toContain('http/routes.ts');
  });
});
