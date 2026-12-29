import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url).pathname;
const eslint = new ESLint({ cwd: root });

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${filePath}` });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal:${m.message}`);
}

// Each fixture is a [code, file] pair; `fail` must report the rule, `pass` must not report it (QA-122).
const cases: { rule: string; file: string; fail: string; pass: string }[] = [
  {
    rule: 'pp/no-new-date-plan-date',
    file: 'packages/engine/src/example.ts',
    fail: "export const a = (project: { startDate: string }) => new Date(project.startDate);\nexport const b = new Date('2027-02-28');\n",
    pass: 'export const a = new Date(); export const b = new Date(1_800_000_000_000); export const c = (iso: string) => new Date(iso);\n',
  },
  {
    rule: 'pp/testid-pattern',
    file: 'apps/web/src/example.tsx',
    fail: 'export const A = () => <div data-testid="Shell_Today" />;\nexport const B = () => <div data-testid="widget-box" />;\n',
    pass: 'export const A = ({ id }: { id: string }) => <div data-testid="shell-today"><i data-testid={`roadmap-bar-${id}`} /><b data-testid="projects-cell-alpha-upgrade-startDate" /></div>;\n',
  },
  {
    rule: 'pp/no-banned-test-constructs',
    file: 'apps/api/test/example.test.ts',
    fail: "test.only('x', () => {}); it.skip('y', () => {}); export default { retries: 2 }; await page.waitForTimeout(10);\n",
    pass: "test('x', () => {}); export default { retries: 0, retry: 0 };\n",
  },
  {
    rule: 'pp/no-http-client',
    file: 'apps/api/src/example.ts',
    fail: "import axios from 'axios';\nimport { request } from 'node:https';\nexport const go = () => fetch('http://example.test');\nvoid axios; void request;\n",
    pass: "import { readFileSync } from 'node:fs';\nexport const read = () => readFileSync('x', 'utf8');\n",
  },
  {
    rule: 'no-console',
    file: 'apps/api/src/example.ts',
    fail: "export const log = () => console.log('x');\n",
    pass: "export const log = () => console.error('x');\n",
  },
];

describe('ESLint rules', () => {
  it('P00-AC-12 [unit] each rule exists with a failing and a passing fixture: new Date( on plan dates, data-testid pattern, banned test constructs, HTTP-client imports in apps/api, console.log outside scripts', async () => {
    for (const { rule, file, fail, pass } of cases) {
      expect(await ruleIds(fail, file), `${rule} should fail`).toContain(rule);
      expect(await ruleIds(pass, file), `${rule} should pass`).not.toContain(rule);
    }
    // scripts may print; the same console.log in tools/ passes (SEC-630 e)
    expect(await ruleIds("export const log = () => console.log('x');\n", 'tools/example.ts')).not.toContain('no-console');
    // the HTTP-client rule is scoped to apps/api/src: the web client and tests are not covered by it
    expect(await ruleIds("import axios from 'axios'; void axios;\n", 'apps/web/src/example.ts')).not.toContain('pp/no-http-client');
    // SEC-630 (c), (d): $where and eval are banned
    expect(await ruleIds("export const q = { $where: 'x' }; eval('1');\n", 'apps/api/src/example.ts')).toEqual(expect.arrayContaining(['no-restricted-syntax', 'no-eval']));
  });
});
