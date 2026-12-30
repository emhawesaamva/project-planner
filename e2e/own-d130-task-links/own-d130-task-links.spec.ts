// OWN-D130 (app problem P17, 2026-12-26): the Jira keys of a task are links beside its name, built from `settings.jiraBaseUrl`, and are entered in the
// Add and Edit task dialog. On a database of its own; the external address is never opened, only the link's attributes are read. Synthetic values only.
import { MongoClient } from 'mongodb';
import type { APIRequestContext, Page } from '@playwright/test';
import { MONGO_URI } from '../support/api-process.ts';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('tl');
test.describe.configure({ mode: 'serial' });

const BASE = 'https://jira.invalid';
const KEY = 'task-links';
interface Ref { system: string; key: string; url: string | null; note: string | null }
interface Row { id: string; version: number; name: string; externalRefs: Ref[] }
const jira = (key: string): Ref => ({ system: 'jira', key, url: null, note: null });
const other: Ref = { system: 'github', key: 'SYN-900', url: 'https://code.invalid/900', note: null };
const dlg = (page: Page) => page.getByTestId('dialog-task-form');
const field = (page: Page) => dlg(page).getByLabel(/^Jira keys/);
const save = (page: Page) => page.getByTestId('project-taskform-save');
const link = (page: Page, key: string) => page.getByTestId('project-tasks-table').getByRole('link', { name: `${key} (opens in a new tab)`, exact: true });

async function setJiraBase(request: APIRequestContext, site: Site, bearer: string, value: string | null): Promise<void> {
  const reason = 'OWN-D130 e2e fixture data (synthetic)';
  const settings = await read<{ version: number }>(request, site, bearer, '/settings');
  const headers = { authorization: `Bearer ${bearer}` };
  const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { jiraBaseUrl: value } };
  const preview = await request.post(`${site.api.baseUrl}/api/v1/changes/preview`, { headers, data: { operations: [operation], reason } });
  expect(preview.status(), await preview.text()).toBe(200);
  const previewHash = ((await preview.json()) as { data: { previewHash: string } }).data.previewHash;
  const patched = await request.patch(`${site.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${settings.version}"` }, data: { jiraBaseUrl: value, reason, previewHash } });
  expect(patched.status(), await patched.text()).toBe(200);
}
const row = async (request: APIRequestContext, site: Site, bearer: string, name: string): Promise<Row> => {
  const found = (await read<Row[]>(request, site, bearer, `/projects/${KEY}/tasks`)).find((task) => task.name === name);
  if (!found) throw new Error(`no task ${name}`);
  return found;
};

test.describe('Jira keys on tasks (OWN-D130)', () => {
  test('OWN-D130-AC-02 [e2e] keys typed in Add task are saved upper-cased and shown as links that open in a new tab, on the project page and in the expanded card', async ({ page, request, entrySite, bearer }) => {
    await setJiraBase(request, entrySite, bearer, BASE);
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Task Links', lifecycle: 'active', startDate: '2026-12-07' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByTestId('project-task-add').click();
    await dlg(page).getByLabel('Name').fill('Build');
    await field(page).fill('see the ticket');
    await field(page).press('Enter');
    await expect(page.getByTestId('project-taskform-error-externalRefs')).toHaveText('Enter Jira keys such as ABC-123, separated by commas.');
    await expect(field(page)).toBeFocused();
    await expectNoSeriousViolations(page, 'the task dialog with an error on Jira keys');
    expect(sent).toHaveLength(0);
    await field(page).fill('syn-101, SYN-102');
    await field(page).press('Enter');
    await expect(dlg(page)).toBeHidden();
    expect(sent[0]?.body).toEqual({ name: 'Build', effortDays: null, milestoneId: null, description: null, externalRefs: [jira('SYN-101'), jira('SYN-102')] });
    for (const key of ['SYN-101', 'SYN-102']) {
      await expect(link(page, key)).toHaveAttribute('href', `${BASE}/browse/${key}`);
      await expect(link(page, key)).toHaveAttribute('target', '_blank');
      await expect(link(page, key)).toHaveAttribute('rel', 'noopener noreferrer nofollow');
      await expect(link(page, key)).toHaveText(key);
    }
    await expectNoSeriousViolations(page, 'the project page with task links');

    const id = (await row(request, entrySite, bearer, 'Build')).id;
    await visit(page, entrySite, '/projects?view=cards', 'projects-ready');
    const card = page.getByTestId(`projects-card-${KEY}`).first();
    const chip = page.getByTestId(`projects-peek-task-${id}-ref-SYN-101`);
    if (!(await chip.isVisible())) await card.getByRole('button', { expanded: false }).first().click();
    await expect(chip.getByRole('link')).toHaveAttribute('href', `${BASE}/browse/SYN-101`);
  });

  test('OWN-D130-AC-03 [e2e] Edit task changes and clears the keys with If-Match; a reference of another system stays and is not a link', async ({ page, request, entrySite, bearer }) => {
    const before = await row(request, entrySite, bearer, 'Build');
    await write(request, entrySite, bearer, 'patch', `/tasks/${before.id}`, { externalRefs: [...before.externalRefs, other] }, before.version);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const edit = page.getByRole('button', { name: 'Edit task Build' });
    const otherChip = page.getByTestId(`project-task-${before.id}-ref-SYN-900`);
    await expect(otherChip).toHaveText('SYN-900');
    await expect(otherChip.getByRole('link')).toHaveCount(0); // its stored address is not used
    await edit.click();
    await expect(field(page)).toHaveValue('SYN-101, SYN-102');
    await field(page).fill('SYN-103');
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/tasks/${before.id}`, body: { externalRefs: [jira('SYN-103'), other] } });
    expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(link(page, 'SYN-103')).toHaveAttribute('href', `${BASE}/browse/SYN-103`);
    await expect(link(page, 'SYN-101')).toHaveCount(0);
    await edit.click();
    await field(page).fill('');
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    await expect(link(page, 'SYN-103')).toHaveCount(0);
    expect((await row(request, entrySite, bearer, 'Build')).externalRefs).toEqual([other]);
  });

  test('OWN-D130-AC-04 [e2e] when someone changed the task meanwhile the typed keys stay, and Save again keeps them and what the other person added', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit task Build' }).click();
    await field(page).fill('SYN-104');
    const now = await row(request, entrySite, bearer, 'Build');
    const added: Ref = { system: 'github', key: 'SYN-901', url: null, note: 'theirs' };
    await write(request, entrySite, bearer, 'patch', `/tasks/${now.id}`, { name: 'Build (theirs)', externalRefs: [...now.externalRefs, added] }, now.version);
    await save(page).click();
    await expect(page.getByTestId('project-taskform-error')).toHaveText('Someone changed this since you opened it. Save again to keep your values, or Cancel to see theirs.');
    await expect(field(page)).toHaveValue('SYN-104');
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect((await row(request, entrySite, bearer, 'Build (theirs)')).externalRefs).toEqual([jira('SYN-104'), other, added]);
    await page.getByRole('button', { name: 'Edit task Build (theirs)' }).click();
    await field(page).fill('SYN-105');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(link(page, 'SYN-104')).toBeVisible();
  });

  test('OWN-D130-AC-05 [e2e] a viewer and a contributor see the links and no Edit; with no Jira address in the settings the key is plain text, also when an address is stored with it', async ({ page, request, entrySite, bearer }) => {
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(link(page, 'SYN-104')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Edit task/ })).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
    const now = await row(request, entrySite, bearer, 'Build (theirs)');
    await write(request, entrySite, bearer, 'patch', `/tasks/${now.id}`, { externalRefs: [{ ...jira('SYN-104'), url: 'https://elsewhere.invalid/SYN-104' }] }, now.version);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(link(page, 'SYN-104')).toHaveAttribute('href', `${BASE}/browse/SYN-104`);
    await setJiraBase(request, entrySite, bearer, null);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const chip = page.getByTestId(`project-task-${now.id}-ref-SYN-104`);
    await expect(chip).toHaveText('SYN-104');
    await expect(chip.getByRole('link')).toHaveCount(0);
  });

  test('owner 2026-12-30 [e2e] a note from before the text rule: the form says, once the keys differ, that it loses its hidden characters with the save, and it does', async ({ page, request, entrySite, bearer }) => {
    const task = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Old note', externalRefs: [{ ...jira('SYN-201'), note: 'Agreed' }] });
    const client = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // no request can store such a text any more
    try {
      await client.db(entrySite.api.dbName).collection('tasks').updateOne({ _id: task.id as never }, { $set: { 'externalRefs.0.note': 'Agr\u0085eed' } });
    } finally { await client.close(); }
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Edit task Old note' }).click();
    const cut = page.getByTestId('project-taskform-cut');
    await expect(field(page)).toHaveValue('SYN-201');
    await expect(cut).toHaveCount(0);
    await field(page).fill('SYN-201, SYN-202');
    await expect(cut).toHaveText('Hidden characters that cannot be saved are left out of the note on SYN-201. Every character you can see stays.');
    await expectNoSeriousViolations(page, 'the task form with the line about hidden characters');
    await field(page).fill('SYN-201');
    await expect(cut).toHaveCount(0);
    await field(page).fill('SYN-201, SYN-202');
    await save(page).click();
    await expect(dlg(page)).toBeHidden();
    expect((await row(request, entrySite, bearer, 'Old note')).externalRefs).toEqual([{ ...jira('SYN-201'), note: 'Agreed' }, jira('SYN-202')]);
  });
});
