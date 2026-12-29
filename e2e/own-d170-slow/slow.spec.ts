// OWN-D170: a slow connection. The re-read after a save takes seconds: the form that was saved is not an edit any more, and it moves on without a question. After
// signing in again in the middle of an edit, the dialog stays until the new session is read, so the next save carries its token. An edit that is really not
// saved is still asked about, and a re-read that fails holds nobody. The plan is built through the API. Today is Friday 2026-12-04. Synthetic names only.
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';
import { MONGO_URI } from '../support/api-process.ts';
import { signInWith } from '../support/site.ts';

const test = entryTest('sl');
test.describe.configure({ mode: 'default' }); // one after the other on one site; each stands on its own

const SLOW_MS = 1500;
const TABLE = '/projects?view=table';
interface Doc { id: string; key: string; title: string; summary: string | null }
const projects = (request: APIRequestContext, site: Site, bearer: string) => read<Doc[]>(request, site, bearer, '/projects');
const add = <T = Doc>(request: APIRequestContext, site: Site, bearer: string, path: string, body: Record<string, unknown>) => write<T>(request, site, bearer, 'post', path, body);
const question = (page: Page) => page.getByTestId('dialog-unsaved');
const isSave = (method: string, path: string): boolean => method !== 'GET' && !path.startsWith('/api/v1/auth/') && path !== '/api/v1/changes/preview';

/** From the first save on, every read of the page waits `SLOW_MS` before it is sent (`fail`: it is answered with a 500 instead). The dry runs are not slowed: they come back first. */
async function slowAfterSave(page: Page, fail = false): Promise<void> {
  let saved = false;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    if (isSave(request.method(), new URL(request.url()).pathname)) {
      const response = await route.fetch();
      saved = true;
      await route.fulfill({ response });
      return;
    }
    if (request.method() !== 'GET' || !saved) { await route.fallback(); return; }
    if (fail) { await route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Broken', status: 500, code: 'internal', detail: 'Broken.', requestId: 'req_synthetic' }) }); return; }
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    await route.fallback().catch(() => undefined); // the page has moved on and does not want it any more
  });
}
/** Every text the form shows as an error while it is open, so one that comes and goes is seen too. */
async function errorsSeen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(`(() => {
    window.errorsSeen = [];
    const look = () => { for (const el of document.querySelectorAll('dialog[open] [role="alert"]')) if (!window.errorsSeen.includes(el.textContent)) window.errorsSeen.push(el.textContent); };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  })()`);
  return () => page.evaluate('window.errorsSeen') as Promise<string[]>;
}

async function endSessions(site: Site): Promise<void> {
  const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try { await handle.db(site.api.dbName).collection('sessions').deleteMany({}); } finally { await handle.close(); }
}

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  if ((await projects(request, entrySite, bearer)).length === 0) {
    const person = await add<{ id: string }>(request, entrySite, bearer, '/people', { name: 'Sid Slow', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    for (const [key, title] of [['slow-main', 'Slow Main'], ['slow-archive', 'Slow Archive'], ['slow-delete', 'Slow Delete'], ['slow-keys', 'Slow Keys']]) await add(request, entrySite, bearer, '/projects', { key, title, startDate: '2026-12-07', lifecycle: 'active' });
    await add(request, entrySite, bearer, '/projects/slow-main/assignments', { personId: person.id, allocationPercent: 100 });
    const milestone = await add(request, entrySite, bearer, '/projects/slow-main/milestones', { name: 'Built' });
    await add(request, entrySite, bearer, '/projects/slow-main/tasks', { name: 'Build it', milestoneId: milestone.id, effortDays: 3 });
    await add(request, entrySite, bearer, '/projects/slow-main/tasks', { name: 'Test it', effortDays: 2 });
  }
  await request.dispose();
});

test.describe('a form that was saved moves on, however slow the re-read', () => {
  test('OWN-D170-AC-01 [e2e] New project: saved right after the last key, the page of the new project opens; nothing is asked and no error is shown', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await slowAfterSave(page);
    const errors = await errorsSeen(page);
    await page.getByTestId('projects-button-new').click();
    await page.getByTestId('project-newform-title').fill('Slow Made');
    await page.getByTestId('project-newform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-made$/);
    await expect(page.getByTestId('project-header-title')).toHaveText('Slow Made');
    await expect(question(page)).toBeHidden();
    expect(await errors()).toEqual([]);
    expect((await projects(request, entrySite, bearer)).filter((one) => one.title === 'Slow Made')).toHaveLength(1);
  });

  test('OWN-D170-AC-01 [e2e] Duplicate: the page of the copy opens; nothing is asked and no error is shown', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/projects/slow-main', 'project-ready');
    await slowAfterSave(page);
    const errors = await errorsSeen(page);
    await page.getByTestId('project-button-duplicate').click();
    await page.getByTestId('project-copyform-title').fill('Slow Copy');
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-copy$/);
    await expect(page.getByTestId('project-header-title')).toHaveText('Slow Copy');
    await expect(question(page)).toBeHidden();
    expect(await errors()).toEqual([]);
    expect((await projects(request, entrySite, bearer)).filter((one) => one.title === 'Slow Copy')).toHaveLength(1);
  });

  test('OWN-D170-AC-02 [e2e] quick add with Add another: no error is shown while the page is read again, the form opens again empty, and Open in the toast is not asked about', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await slowAfterSave(page);
    const errors = await errorsSeen(page);
    await page.getByTestId('shell-button-add').click();
    await page.getByTestId('shell-add-kind-project').click();
    await page.getByTestId('shell-add-another').check();
    const title = page.getByTestId('project-newform-title');
    await title.fill('Slow Quick');
    await page.getByTestId('project-newform-save').click();
    await expect(title).toHaveValue('');
    expect(await errors()).toEqual([]);
    await page.getByTestId('toast-project-new').getByRole('link', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/projects\/slow-quick$/);
    await expect(question(page)).toBeHidden();
  });

  test('OWN-D170-AC-02 [e2e] split, archive, delete and a group in Settings: each closes without a question or an error', async ({ page, request, entrySite, bearer }) => {
    const tasks = await read<{ id: string; name: string }[]>(request, entrySite, bearer, '/projects/slow-main/tasks');
    await visit(page, entrySite, '/projects/slow-main', 'project-ready');
    await slowAfterSave(page);
    let errors = await errorsSeen(page);
    await page.getByTestId('project-button-split').click();
    await page.getByTestId('project-splitform-startDate').fill('1/11/27');
    await page.getByTestId(`project-split-check-${tasks.find((one) => one.name === 'Test it')?.id}`).check();
    await expect(page.getByTestId('project-split-result')).toHaveAttribute('data-state', 'ready');
    await page.getByTestId('project-splitform-save').click();
    await expect(page.getByTestId('dialog-split')).toHaveCount(0);
    expect(await errors()).toEqual([]);
    await page.getByTestId('toast-split').getByRole('link', { name: 'Open' }).click();
    await expect(page).not.toHaveURL(/\/projects\/slow-main$/);
    await expect(question(page)).toBeHidden();

    await visit(page, entrySite, '/settings/projects', 'settings-ready');
    errors = await errorsSeen(page);
    await page.getByTestId('settings-project-slow-archive-archive').click();
    await page.getByTestId('dialog-project-archive').getByRole('button', { name: /^Archive/ }).click();
    await expect(page.getByTestId('dialog-project-archive')).toHaveCount(0);
    await page.getByTestId('settings-project-slow-delete-delete').click();
    await page.getByTestId('dialog-project-delete').getByRole('button', { name: /^Delete/ }).click();
    await expect(page.getByTestId('dialog-project-delete')).toHaveCount(0);
    expect(await errors()).toEqual([]);

    await visit(page, entrySite, '/settings/groups', 'settings-ready');
    errors = await errorsSeen(page);
    await page.getByTestId('settings-group-add').click();
    await page.getByTestId('settings-groupform-name').fill('Slow Group');
    await page.getByTestId('settings-groupform-save').click();
    await expect(page.getByTestId('dialog-settings-group')).toBeHidden();
    await expect(page.getByTestId('settings-groups-table')).toContainText('Slow Group');
    await expect(question(page)).toBeHidden();
    expect(await errors()).toEqual([]);
  });

  test('OWN-D170-AC-03 [e2e] a re-read that fails holds nobody: the page of the new project opens and says itself that it cannot be read', async ({ page, entrySite }) => {
    await visit(page, entrySite, TABLE, 'projects-ready');
    await slowAfterSave(page, true);
    await page.getByTestId('projects-button-new').click();
    await page.getByTestId('project-newform-title').fill('Slow Broken');
    await page.getByTestId('project-newform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-broken$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'wait' });
    await page.getByRole('button', { name: 'Retry' }).first().click();
    await expect(page.getByTestId('project-header-title')).toHaveText('Slow Broken');
  });

  test('OWN-D170-AC-04 [e2e] Duplicate whose answer was lost: the same can be sent again as the message says, and the copy is made once', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/projects/slow-main', 'project-ready');
    let lost = false;
    await page.route('**/api/v1/changes', async (route) => {
      if (lost) { await route.fallback(); return; }
      lost = true;
      await route.fetch(); // the server makes the copy; its answer never arrives
      await new Promise((resolve) => setTimeout(resolve, SLOW_MS)); // the dry run is answered meanwhile
      await route.abort();
    });
    await page.getByTestId('project-button-duplicate').click();
    await page.getByTestId('project-copyform-title').fill('Slow Lost');
    await page.getByTestId('project-copyform-save').click();
    await expect(page.getByTestId('project-copyform-error')).toContainText('try again without changing anything: it is saved only once.');
    await expect(page.getByTestId('project-copyform-save')).toBeEnabled();
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-lost$/);
    expect((await projects(request, entrySite, bearer)).filter((one) => one.title === 'Slow Lost')).toHaveLength(1);
  });
});

test.describe('an edit that is not saved is still asked about', () => {
  test('OWN-D170-AC-05 [e2e] typed and not saved, and refused by the server: Back asks, Keep editing keeps the text; a key that is taken still holds Save', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await page.getByRole('link', { name: 'Projects', exact: true }).first().click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await slowAfterSave(page);
    await page.getByTestId('projects-button-new').click();
    const title = page.getByTestId('project-newform-title');
    await title.fill('Slow Kept');
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(question(page)).toBeHidden();
    await expect(title).toHaveValue('Slow Kept');

    await page.getByTestId('project-newform-key').fill('slow-main');
    await expect(page.getByTestId('project-newform-key')).toHaveValue('slow-main');
    await page.getByTestId('project-newform-save').click(); // before the dry run has said that the key is taken: the server refuses the save
    await expect(page.getByTestId('project-newform-error-key')).toBeVisible();
    await expect(page.getByTestId('project-newform-save')).toBeDisabled();
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await page.getByTestId('dialog-unsaved-leave').click();
    await expect(page.getByTestId('quarters-ready')).toBeAttached();
  });
});

test.describe('what New project and Duplicate ask of the server', () => {
  test('OWN-D170-AC-08 [e2e] a copy that was undone keeps its key: the next one proposes the next free key, also for another title, and can be made', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects/slow-keys', 'project-ready');
    const [title, key] = [page.getByTestId('project-copyform-title'), page.getByTestId('project-copyform-key')];
    await page.getByTestId('project-button-duplicate').click();
    await expect(title).toBeFocused();
    await expect(key).toHaveValue('slow-keys-copy');
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-keys-copy$/);
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toBeVisible();

    await visit(page, entrySite, '/projects/slow-keys', 'project-ready');
    await page.getByTestId('project-button-duplicate').click();
    await expect(key).toHaveValue('slow-keys-copy-2');
    await title.fill('Slow Main');
    await expect(key).toHaveValue('slow-main-2');
    await title.fill('Slow Keys (copy)');
    await expect(key).toHaveValue('slow-keys-copy-2');
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(/\/projects\/slow-keys-copy-2$/);
  });

  test('OWN-D170-AC-08 [e2e] the keys in use cannot be read: Duplicate opens all the same and proposes the key that follows the title', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects/slow-main', 'project-ready');
    await page.route(/\/api\/v1\/projects\?.*previousKeys/, (route) => route.abort());
    await page.getByTestId('project-button-duplicate').click();
    await expect(page.getByTestId('project-copyform-key')).toHaveValue('slow-main-copy');
    await expect(page.getByTestId('project-copyform-save')).toBeEnabled();
  });

  test('OWN-D174-AC-09 [e2e] a slow read of the keys in use: New project and quick add open at once and keep what is typed; when it comes a taken proposal becomes the free one, the keyboard stays where it is, and a typed key is left alone', async ({ page, entrySite }) => {
    let answer: () => void = () => undefined;
    let asked = Promise.resolve();
    const hold = () => { asked = new Promise((resolve) => { answer = resolve; }); };
    await page.route(/\/api\/v1\/projects\?.*previousKeys/, async (route) => { await asked; await route.fallback().catch(() => undefined); });
    const [title, key, summary] = ['title', 'key', 'summary'].map((name) => page.getByTestId(`project-newform-${name}`)) as [ReturnType<Page['getByTestId']>, ReturnType<Page['getByTestId']>, ReturnType<Page['getByTestId']>];
    const leave = async () => { await page.getByTestId('project-newform-cancel').click(); await page.getByTestId('dialog-unsaved-leave').click(); await expect(title).toHaveCount(0); };
    await visit(page, entrySite, TABLE, 'projects-ready');

    // the question mark makes another title of it, so only the key is taken
    hold();
    await page.getByTestId('projects-button-new').click();
    await expect(title).toBeFocused();
    await page.keyboard.type('Slow Keys?');
    await expect(key).toHaveValue('slow-keys');
    await expect(page.getByTestId('project-newform-error-key')).toBeVisible(); // until the keys are there the server says it
    await summary.focus();
    await page.keyboard.type('Typed ');
    answer();
    await expect(key).toHaveValue('slow-keys-2');
    await expect(summary).toBeFocused();
    await page.keyboard.type('on.');
    await expect(summary).toHaveValue('Typed on.');
    await expect(title).toHaveValue('Slow Keys?');
    await expect(page.getByTestId('project-newform-error-key')).toHaveCount(0);
    await title.fill('Slow Main?'); // the key still follows the title
    await expect(key).toHaveValue('slow-main-2');
    await leave();

    // a key that was typed stays, taken or not
    hold();
    await page.getByTestId('projects-button-new').click();
    await title.fill('Slow Keys?');
    await key.fill('slow-main');
    const read = page.waitForResponse((response) => response.url().includes('previousKeys'));
    answer();
    await read;
    await expect(page.getByTestId('project-newform-error-key')).toBeVisible();
    await expect(key).toHaveValue('slow-main');
    await leave();

    // quick add, and the caret stays in the title that is being typed
    hold();
    await page.getByTestId('shell-button-add').click();
    await page.getByTestId('shell-add-kind-project').click();
    await expect(title).toBeFocused();
    await page.keyboard.type('Slow Keys');
    answer();
    await expect(key).toHaveValue('slow-keys-2');
    await page.keyboard.type('!');
    await expect(title).toHaveValue('Slow Keys!');
    await expect(key).toHaveValue('slow-keys-2');
    await leave();
  });

  test('OWN-D174-AC-10 [e2e] saved before the keys in use are read: the refusal stands at the key, and what was sent is not changed under it when they come', async ({ page, entrySite }) => {
    let answer: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => { answer = resolve; });
    await visit(page, entrySite, TABLE, 'projects-ready');
    await page.route(/\/api\/v1\/projects\?.*previousKeys/, async (route) => { await asked; await route.fallback().catch(() => undefined); });
    await page.route('**/api/v1/changes/preview', (route) => route.abort()); // no dry run holds the save
    await page.getByTestId('projects-button-new').click();
    await page.getByTestId('project-newform-title').fill('Slow Keys?');
    await page.getByTestId('project-newform-save').click();
    const error = page.getByTestId('project-newform-error-key');
    await expect(error).toContainText('already used');
    const read = page.waitForResponse((response) => response.url().includes('previousKeys'));
    answer();
    await read;
    await expect(page.getByTestId('project-newform-key')).toHaveValue('slow-keys');
    await expect(error).toContainText('already used');
    await expect(page.getByTestId('project-newform-title')).toHaveValue('Slow Keys?');
    await page.getByTestId('project-newform-title').fill('Slow Keys??'); // the next change of the title takes the free one
    await expect(page.getByTestId('project-newform-key')).toHaveValue('slow-keys-2');
  });

  for (const [what, button, form, made] of [['Duplicate', 'project-button-duplicate', 'project-copyform', 'slow-typed-copy'], ['Split', 'project-button-split', 'project-splitform', 'slow-typed-split']] as const) {
    test(`OWN-D170-AC-10 [e2e] ${what}: the keys in use cannot be read, and the page is read again after a refused save: the form stays open with what was typed, and can be saved`, async ({ page, request, entrySite, bearer }) => {
      const source = await add(request, entrySite, bearer, '/projects', { key: `${made}-source`, title: `Source of ${what}`, startDate: '2026-12-07', lifecycle: 'active' });
      const task = await add(request, entrySite, bearer, `/projects/${source.key}/tasks`, { name: 'Moves', effortDays: 1 });
      await visit(page, entrySite, `/projects/${source.key}`, 'project-ready');
      await page.route(/\/api\/v1\/projects\?.*previousKeys/, (route) => route.abort());
      await page.getByTestId(button).click();
      const [title, key, save] = [page.getByTestId(`${form}-title`), page.getByTestId(`${form}-key`), page.getByTestId(`${form}-save`)];
      if (what === 'Split') {
        await page.getByTestId(`${form}-startDate`).fill('1/11/27');
        await page.getByTestId(`project-split-check-${task.id}`).check();
      }
      await title.fill(`Typed ${what}`);
      await key.fill(made);
      await expect(save).toBeEnabled();
      if (what === 'Split') await expect(page.getByTestId('project-split-result')).toHaveAttribute('data-state', 'ready');
      await page.route('**/api/v1/changes', (route) => route.fulfill(problem(409, 'version_conflict')));
      const again = page.waitForRequest((one) => one.method() === 'GET' && one.url().includes('previousKeys')); // the re-read asks for the keys again
      await save.click();
      await again;
      await expect(page.getByTestId(`${form}-error`)).toBeVisible();
      await expect(title).toHaveValue(`Typed ${what}`);
      await expect(key).toHaveValue(made);
      await page.unroute('**/api/v1/changes');
      if (what === 'Split') await expect(page.getByTestId('project-split-result')).toHaveAttribute('data-state', 'ready');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(page.getByTestId(form)).toHaveCount(0);
      expect((await projects(request, entrySite, bearer)).map((one) => one.key)).toContain(made);
    });
  }

  test('OWN-D170-AC-09 [e2e] a title shaped like a secret is marked, holds Save and is not sent, in New project and in Duplicate', async ({ page, entrySite }) => {
    const asked: string[] = [];
    page.on('request', (one) => { if (new URL(one.url()).pathname === '/api/v1/changes/preview') asked.push(one.postData() ?? ''); });
    for (const [path, ready, button, form] of [[TABLE, 'projects-ready', 'projects-button-new', 'project-newform'], ['/projects/slow-main', 'project-ready', 'project-button-duplicate', 'project-copyform']] as const) {
      asked.length = 0;
      await visit(page, entrySite, path, ready);
      await page.getByTestId(button).click();
      await page.getByTestId(`${form}-title`).fill('Slow 123-45-6789'); // synthetic, only the shape matters
      await expect(page.getByTestId(`${form}-error-title`)).toHaveText('This text looks like a number shaped like a Social Security number. Remove it and save again.');
      await expect(page.getByTestId(`${form}-save`)).toBeDisabled();
      const marked = await page.evaluate('performance.now()') as number;
      await expect.poll(async () => (await page.evaluate('performance.now()') as number) - marked, { message: 'longer than the pause before a dry run' }).toBeGreaterThan(1000);
      await page.getByTestId(`${form}-title`).fill('Slow Clean');
      await expect.poll(() => asked.filter((body) => body.includes('Slow Clean')).length).toBeGreaterThan(0);
      expect(asked.filter((body) => body.includes('123-45-6789'))).toEqual([]);
    }
  });
});

test.describe('signing in again in the middle of an edit', () => {
  /** A summary half typed on the page of `slow-main`, its session ended, and the save refused with a 401. */
  async function refusedEdit(page: Page, site: Site, text: string): Promise<void> {
    await visit(page, site, '/projects/slow-main', 'project-ready');
    await page.getByTestId('project-edit-summary').click();
    await page.getByTestId('project-edit-summary-input').fill(text);
    await endSessions(site);
    await page.getByTestId('project-edit-summary-save').click();
    await expect(page.getByTestId('dialog-signin')).toBeVisible();
  }
  const patched = (page: Page) => page.waitForResponse((response) => response.request().method() === 'PATCH');

  test('OWN-D170-AC-06 [e2e] the dialog stays until the new session is read, and a save made the moment it closes is accepted', async ({ page, request, entrySite, bearer }) => {
    await refusedEdit(page, entrySite, 'Typed before the session ended.');
    const sent = writesOf(page);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/auth/session', async (route) => { await held; await route.fallback(); });
    await signInWith(page, entrySite.password);
    const dialog = page.getByTestId('dialog-signin');
    await expect(page.getByTestId('auth-reading')).toHaveText('Signed in. One moment…');
    await expect(page.getByTestId('auth-button-submit')).toHaveCount(0); // nothing to press twice
    await expectNoSeriousViolations(page, 'the dialog while the session is read');
    await expect(dialog).toBeVisible();
    release();
    await expect(dialog).toBeHidden();
    const answer = patched(page);
    await page.getByTestId('project-edit-summary-save').click();
    expect((await answer).status()).toBe(200);
    expect(sent.map((one) => `${one.method} ${one.path.replace(/prj_[A-Z0-9]+/, 'PROJECT')}`)).toEqual(['POST /auth/login', 'PATCH /projects/PROJECT']);
    expect((await read<Doc>(request, entrySite, bearer, '/projects/slow-main')).summary).toBe('Typed before the session ended.');
  });

  test('OWN-D170-AC-07 [e2e] the new session cannot be read: the dialog says so, Try again reads it without the password, what was typed is kept, and the save is accepted', async ({ page, request, entrySite, bearer }) => {
    await refusedEdit(page, entrySite, 'Typed before the connection broke.');
    let failures = 2;
    await page.route('**/api/v1/auth/session', async (route) => { if (failures === 0) { await route.fallback(); return; } failures -= 1; await route.abort(); });
    await signInWith(page, entrySite.password);
    const again = page.getByTestId('auth-button-retry');
    await expect(page.getByTestId('auth-reading-error')).toContainText('it could not read your new session. What you typed is kept.');
    await expect(again).toBeFocused();
    await expectNoSeriousViolations(page, 'the dialog when the session cannot be read');
    await page.keyboard.press('Enter');
    await expect.poll(() => failures).toBe(0);
    await expect(again).toBeFocused(); // failed once more: the same again
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dialog-signin')).toBeHidden();
    await expect(page.getByTestId('project-edit-summary-input')).toHaveValue('Typed before the connection broke.');
    const answer = patched(page);
    await page.getByTestId('project-edit-summary-save').click();
    expect((await answer).status()).toBe(200);
    expect((await read<Doc>(request, entrySite, bearer, '/projects/slow-main')).summary).toBe('Typed before the connection broke.');
  });
});
