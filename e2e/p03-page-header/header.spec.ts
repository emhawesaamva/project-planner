// R2-PAGE steps 1 and 2: the entry foundation (edit host, date and day fields, Markdown editor, optimistic save and rollback, the conflict message,
// the preview line) and the header facts and Plan brief of the project page. The plan is built through the API on a database of its own; the page
// does every write under test, with real keyboard and pointer input. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, problem, asRole, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';

const test = entryTest('hd');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-header';
const CARRY = 'entry-carry';
const SIZED = 'entry-sized';
const field = (page: Page, name: string) => page.getByTestId(`project-edit-${name}`);
const input = (page: Page, name: string) => page.getByTestId(`project-edit-${name}-input`);

interface Project { id: string; version: number; title: string; startDate: string | null }

test.describe('Header facts and Plan brief (R2-PAGE)', () => {
  test('P03-AC-20 [e2e] the owner edits the Plan brief and the other header facts in place: Ctrl+Enter saves the brief, every field is one PATCH of that field with If-Match', async ({ page, request, entrySite, bearer }) => {
    await test.step('the title, the start date and the Plan brief: one PATCH per field with If-Match, only that field, focus back on the value', async () => {
      const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Hale Header', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
      await write(request, entrySite, bearer, 'post', '/groups', { name: 'Platform' });
      await write(request, entrySite, bearer, 'post', '/goals', { name: 'Modernise', outcome: 'Fewer legacy systems.', color: '#1f6feb' });
      const project = await write<Project>(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Header', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
      await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });

      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(page.getByTestId('project-header-end')).toContainText('12/18/26');
      const sent = writesOf(page);

      // title: click the value, type, Enter
      await field(page, 'title-display').click();
      await expect(input(page, 'title')).toBeFocused();
      await expect(input(page, 'title')).toHaveValue('Entry Header');
      await input(page, 'title').fill('Entry Header Renamed');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('project-header-title')).toHaveText('Entry Header Renamed'); // the heading holds the title only (the tab title is read from it)
      await expect(field(page, 'title')).toBeFocused(); // focus returns to the field's control
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/projects/${project.id}`, body: { title: 'Entry Header Renamed' } });

      // start date: opened from the keyboard, a relative entry, the reading and the preview line before the save
      await field(page, 'startdate').focus();
      await page.keyboard.press('Enter');
      await expect(input(page, 'startdate')).toHaveValue('12/7/26');
      await input(page, 'startdate').fill('+1w');
      await expect(page.getByTestId('project-edit-startdate-note')).toContainText('Mon 12/14/26');
      await expect(page.getByTestId('project-edit-startdate-preview')).toHaveText('End date 12/18/26 → 12/28/26.');
      await page.getByTestId('project-edit-startdate-save').click();
      await expect(page.getByTestId('project-header-start')).toContainText('12/14/26');
      await expect(page.getByTestId('project-header-end')).toContainText('12/28/26'); // the page was read again; 12/25 is a holiday (OWN-D99)
      await expect(field(page, 'startdate')).toBeFocused();
      expect(sent).toHaveLength(2);
      expect(sent[0]?.ifMatch).toMatch(/^"\d+"$/);
      expect(sent[1]?.body).toEqual({ startDate: '2026-12-14' });
      expect(sent[1]?.ifMatch).toMatch(/^"\d+"$/);

      // Plan brief: the Markdown editor; Ctrl+Enter saves, a plain Enter is a new line
      await field(page, 'brief-display').click();
      await input(page, 'brief').fill('## What it is\n\nA **small** upgrade.');
      await page.keyboard.press('Enter');
      await expect(input(page, 'brief')).toBeVisible();
      await page.getByTestId('project-edit-brief-input-preview-toggle').click();
      await expect(page.getByTestId('project-edit-brief-input-preview').locator('strong')).toHaveText('small');
      await input(page, 'brief').press('Control+Enter');
      await expect(page.getByTestId('project-brief-text').locator('strong')).toHaveText('small');
      await expect(field(page, 'brief')).toBeFocused();
      expect(sent).toHaveLength(3);
      expect(sent[2]?.body).toEqual({ brief: '## What it is\n\nA **small** upgrade.' } /* the trailing line break typed with Enter is trimmed */);

      // Esc restores and sends nothing; Enter on an unchanged value sends nothing
      await field(page, 'title-display').click();
      await input(page, 'title').fill('Thrown away');
      await page.keyboard.press('Escape');
      await discardEdit(page); // OWN-D71
      await expect(page.getByTestId('project-header-title')).toContainText('Entry Header Renamed');
      await expect(field(page, 'title')).toBeFocused();
      await field(page, 'title-display').click();
      await page.keyboard.press('Enter');
      await expect(field(page, 'title')).toBeFocused();
      expect(sent).toHaveLength(3);
    });
    await test.step('health, group, goals, tags, Epic, summary and health note; a changed field stays open when another one is opened', async () => {
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      const sent = writesOf(page);

      await field(page, 'health').click();
      await input(page, 'health').selectOption('at-risk');
      // OWN-D71: opening another field keeps a changed one open; its Cancel asks, and nothing is sent for it
      await field(page, 'groupid').click();
      await expect(input(page, 'groupid')).toBeFocused();
      await expect(input(page, 'health')).toHaveValue('at-risk');
      await page.getByTestId('project-edit-health-cancel').click();
      await discardEdit(page);
      await expect(input(page, 'health')).toHaveCount(0);
      await expect(page.getByTestId('project-header-health')).toContainText('On track');
      await input(page, 'groupid').selectOption({ label: 'Platform' });
      await page.getByTestId('project-edit-groupid-save').click();
      await expect(page.getByTestId('project-header-group')).toContainText('Platform');

      await field(page, 'health').click();
      await input(page, 'health').selectOption('at-risk');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('project-header-health')).toContainText('At risk');

      await field(page, 'goalids').click();
      await page.getByLabel('Modernise').check();
      await page.getByTestId('project-edit-goalids-save').click();
      await expect(page.getByTestId('project-header-goals')).toContainText('Modernise');

      await field(page, 'tags').click();
      await input(page, 'tags').fill('Core, infra');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('project-header-tags')).toContainText('core');
      await expect(page.getByTestId('project-header-tags')).toContainText('infra');

      await field(page, 'epic').click();
      await input(page, 'epic').fill('not a key');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('project-edit-epic-error')).toHaveText('An Epic is one Jira key such as KEY-12062.');
      await input(page, 'epic').fill('key-12062');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('project-header-epic')).toContainText('KEY-12062');

      await field(page, 'summary').click();
      await input(page, 'summary').fill('One line about it.');
      await input(page, 'summary').press('Control+Enter');
      await expect(page.getByTestId('project-header-summary')).toContainText('One line about it.');

      await field(page, 'healthnote').click();
      await input(page, 'healthnote').fill('Vendor **slipped** a week.');
      await page.getByTestId('project-edit-healthnote-save').click();
      await expect(page.getByTestId('project-header-healthnote').locator('strong')).toHaveText('slipped');

      expect(sent.map((write) => write.method)).toEqual(['PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH']);
      const bodies = sent.map((write) => write.body as Record<string, unknown>);
      expect(bodies.map((body) => Object.keys(body))).toEqual([['groupId'], ['health'], ['goalIds'], ['tags'], ['epic'], ['summary'], ['healthNote']]);
      expect(bodies[1]).toEqual({ health: 'at-risk' });
      expect(bodies[3]).toEqual({ tags: ['core', 'infra'] });
      expect(bodies[4]).toEqual({ epic: 'KEY-12062' });
      for (const write of sent) expect(write.ifMatch).toMatch(/^"\d+"$/);
      for (const body of bodies) expect(body).not.toHaveProperty('reason'); // REL-AC-08: the UI asks for no reason
    });
  });

  test('P06/AC-30 [e2e] the date field reads the grammar back before the save: eoq, soq and eofy for today 2026-12-04; what it cannot read is said, never sent, and Esc restores', async ({ page, request, entrySite, bearer }) => {
    expect((await read<{ fiscalYearStartMonth: number }>(request, entrySite, bearer, '/settings')).fiscalYearStartMonth).toBe(10); // the fiscal year starts in October
    const before = await read<Project>(request, entrySite, bearer, `/projects/${KEY}`);
    await write(request, entrySite, bearer, 'patch', `/projects/${KEY}`, { startDate: null }, before.version); // an empty field counts from today
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await field(page, 'startdate').click();
    const note = page.getByTestId('project-edit-startdate-note');
    for (const [typed, shown] of [['eoq', 'Thu 12/31/26'], ['soq', 'Fri 1/1/27'], ['eofy', 'Thu 9/30/27'], ['tmrw', 'Sat 12/5/26'], ['+3wd', 'Wed 12/9/26'], ['2/17', 'Wed 2/17/27']] as const) {
      await input(page, 'startdate').fill(typed);
      await expect(note, typed).toContainText(shown);
    }
    // a weekend is accepted with a warning and the Friday before on offer
    await input(page, 'startdate').fill('tmrw');
    await expect(page.getByTestId('project-edit-startdate-weekend')).toHaveText('Saturday');
    await page.getByTestId('project-edit-startdate-fix').click();
    await expect(input(page, 'startdate')).toHaveValue('12/4/26');
    await expect(page.getByTestId('project-edit-startdate-weekend')).toHaveCount(0);

    await input(page, 'startdate').fill('soon');
    const error = page.getByTestId('project-edit-startdate-error');
    await expect(error).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(input(page, 'startdate')).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.press('Enter');
    await expect(input(page, 'startdate')).toHaveValue('soon'); // what was typed is kept
    await expectNoSeriousViolations(page, 'a header field in edit with an error');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('project-header-start')).toContainText('no start date');
    expect(sent).toEqual([]);

    await field(page, 'startdate').click();
    await input(page, 'startdate').fill('12/7');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-start')).toContainText('12/7/26');
    expect(sent.map((write) => write.body)).toEqual([{ startDate: '2026-12-07' }]);
  });

  test('P03-AC-23 [e2e] a save shows the value at once and rolls back with the error under the field: a real 409 after the project changed meanwhile (the message, both values, Take theirs, Keep mine), then a 403 and a lost connection', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await field(page, 'title-display').click();
    await input(page, 'title').fill('Mine');
    // someone else renames the project while the field is open: its version moves on
    const current = await read<Project>(request, entrySite, bearer, `/projects/${KEY}`);
    await write(request, entrySite, bearer, 'patch', `/projects/${KEY}`, { title: 'Theirs' }, current.version);
    await page.keyboard.press('Enter');
    const error = page.getByTestId('project-edit-title-error');
    await expect(error).toContainText('Someone changed this since you opened it.');
    await expect(error).toContainText('It is now Theirs.');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('project-header-title')).not.toContainText('Mine'); // rolled back
    await expect(page.getByTestId('project-edit-title-mine')).toHaveText('Yours: Mine.');
    await expect(page.getByTestId('project-edit-title-keep')).toHaveText('Keep mine');
    await expect(page.getByTestId('project-edit-title-reload')).toHaveText('Take theirs'); // OWN-D126
    await page.getByTestId('project-edit-title-reload').click();
    await expect(page.getByTestId('project-edit-title-conflict')).toHaveCount(0);
    await expect(page.getByTestId('project-header-title')).toHaveText('Theirs');
    await expect(field(page, 'title')).toBeFocused();
    // Keep mine, on a list of choices: both values are said by their names, and the save goes again with the version read then
    const health = async () => read<Project & { health: string }>(request, entrySite, bearer, `/projects/${KEY}`);
    const before = await health();
    const [mine, theirs] = ['on-track', 'at-risk', 'off-track'].filter((value) => value !== before.health) as [string, string];
    await field(page, 'health').click();
    await input(page, 'health').selectOption(mine);
    const mineLabel = await input(page, 'health').locator('option:checked').textContent();
    await write(request, entrySite, bearer, 'patch', `/projects/${KEY}`, { health: theirs }, before.version);
    await page.getByTestId('project-edit-health-save').click();
    await expect(page.getByTestId('project-edit-health-mine')).toHaveText(`Yours: ${mineLabel}.`);
    await page.getByTestId('project-edit-health-keep').click();
    await expect(page.getByTestId('project-edit-health-conflict')).toHaveCount(0);
    await expect(field(page, 'health')).toBeVisible();
    expect((await health()).health).toBe(mine);

    // a 403 (a faked answer) and a lost connection: back in edit, what was typed is kept, the error is under the field
    await page.route('**/api/v1/projects/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(403, 'forbidden')) : route.continue());
    await field(page, 'title-display').click();
    await input(page, 'title').fill('Not allowed');
    await page.keyboard.press('Enter');
    await expect(error).toHaveText('You do not have permission to change this project.');
    await expect(input(page, 'title')).toHaveValue('Not allowed');
    await expect(input(page, 'title')).toBeFocused();
    await page.unroute('**/api/v1/projects/*');
    await page.route('**/api/v1/projects/*', (route) => route.request().method() === 'PATCH' ? route.abort('connectionfailed') : route.continue());
    await page.keyboard.press('Enter');
    await expect(error).toContainText("Can't reach the server");
    await expect(input(page, 'title')).toHaveValue('Not allowed');
    await page.unroute('**/api/v1/projects/*');
    // a 422 in the server's words
    await page.route('**/api/v1/projects/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/title', code: 'project.plan_name_duplicate', message: 'Another plan project has the same plan name.' }])) : route.continue());
    await page.keyboard.press('Enter');
    await expect(error).toHaveText('Another plan project has the same plan name.');
    await page.unroute('**/api/v1/projects/*');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(page.getByTestId('project-header-title')).toHaveText('Theirs'); // nothing was changed
    expect((await read<Project>(request, entrySite, bearer, `/projects/${KEY}`)).title).toBe('Theirs');
  });

  test('R2-PAGE [e2e] a start date carries the open milestones and waits: the preview says how many move, only startDate is sent, the page shows them moved', async ({ page, request, entrySite, bearer }) => {
    const people = await read<{ id: string }[]>(request, entrySite, bearer, '/people');
    await write(request, entrySite, bearer, 'post', '/projects', { key: CARRY, title: 'Entry Carry', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/assignments`, { personId: people[0]?.id ?? '', allocationPercent: 100 });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/waits`, { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
    await visit(page, entrySite, `/projects/${CARRY}`, 'project-ready');
    const sent = writesOf(page);
    await field(page, 'startdate').click();
    await input(page, 'startdate').fill('+1w');
    const preview = page.getByTestId('project-edit-startdate-preview');
    await expect(preview).toContainText('End date');
    await expect(preview).toContainText('moves 1 milestone and 1 wait with it');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-start')).toContainText('12/14/26');
    expect(sent.map((write) => write.body)).toEqual([{ startDate: '2026-12-14' }]); // the server carries the rest
    await expect(page.getByTestId('project-milestone-1-date')).toContainText('12/18/26');
    await expect(page.getByTestId('project-section-waits')).toContainText('12/21/26');
  });

  test('OWN-D50 [e2e] a Scope edit carries the remaining days (the preview says so, only sizeDays is sent); once a task has days, Scope and remaining days are locked "from the tasks: N days"', async ({ page, request, entrySite, bearer }) => {
    const people = await read<{ id: string }[]>(request, entrySite, bearer, '/people');
    await write(request, entrySite, bearer, 'post', '/projects', { key: SIZED, title: 'Entry Sized', startDate: '2026-12-07', sizeDays: 10, remainingDays: 6, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${SIZED}/assignments`, { personId: people[0]?.id ?? '', allocationPercent: 100 });
    await visit(page, entrySite, `/projects/${SIZED}`, 'project-ready');
    const sent = writesOf(page);
    await expect(field(page, 'remainingdays')).toContainText('6 d');
    await field(page, 'sizedays').click();
    await expect(input(page, 'sizedays')).toHaveValue('10');
    await input(page, 'sizedays').fill('90m');
    await expect(page.getByTestId('project-edit-sizedays-error')).toContainText('Scope is a number of days');
    await input(page, 'sizedays').fill('12');
    await expect(page.getByTestId('project-edit-sizedays-preview')).toContainText('remaining days 6 → 8 with it');
    await page.keyboard.press('Enter');
    await expect(field(page, 'sizedays')).toContainText('12 d');
    await expect(field(page, 'remainingdays')).toContainText('8 d');
    expect(sent.map((write) => write.body)).toEqual([{ sizeDays: 12 }]);

    await field(page, 'remainingdays').click();
    await input(page, 'remainingdays').fill('20');
    await expect(page.getByTestId('project-edit-remainingdays-error')).toHaveText("Remaining can't be more than the size.");
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71

    // a task with days arrives (through the API): after a re-read the two fields are locked and say where the size comes from
    await write(request, entrySite, bearer, 'post', `/projects/${SIZED}/tasks`, { name: 'Build', effortDays: 4 });
    await page.reload();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('project-edit-sizedays-locked')).toContainText('from the tasks: 4 days');
    await expect(page.getByTestId('project-edit-remainingdays-locked')).toContainText('from the tasks: 4 days');
    await expect(page.getByTestId('project-edit-sizedays-locked').getByRole('button')).toBeDisabled();
    await expect(field(page, 'sizedays')).toHaveCount(0);
    await expect(field(page, 'remainingdays')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the header with Scope and remaining days locked');
  });

  test('P03/AC-14 [e2e] HTML pasted into the Plan brief becomes Markdown (the allow-list); the script and the handler are gone and the stored brief holds no HTML', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await field(page, 'brief-display').click();
    await input(page, 'brief').fill('');
    // The page script is passed as a string (the e2e project has no DOM lib): an expression that pastes `html` into the brief's textarea.
    const pasted = '<h2>Scope</h2><p onclick="x()">See <a href="https://example.test/spec">the spec</a><script>window.__xss=1</script></p><table><tr><th>Step</th><th>Who</th></tr><tr><td>Build</td><td>Hale</td></tr></table>';
    await page.evaluate(`(() => {
      const area = document.querySelector('[data-testid="project-edit-brief-input"]');
      const data = new DataTransfer();
      data.setData('text/html', ${JSON.stringify(pasted)});
      data.setData('text/plain', 'plain');
      area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await expect(input(page, 'brief')).toHaveValue('## Scope\n\nSee [the spec](https://example.test/spec)\n\n| Step | Who |\n| --- | --- |\n| Build | Hale |');
    await input(page, 'brief').press('Control+Enter');
    await expect(page.getByTestId('project-brief-text').getByRole('link', { name: 'the spec' })).toHaveAttribute('href', 'https://example.test/spec');
    await expect(page.getByTestId('project-brief-text').locator('table')).toHaveCount(1);
    const stored = (await read<{ brief: string }>(request, entrySite, bearer, `/projects/${KEY}`)).brief;
    expect(stored).not.toMatch(/<|script|onclick/);
    expect(await page.evaluate('window.__xss')).toBeUndefined();
  });

  test('R2-PAGE [e2e] a role that may not write reads the header and the brief with no edit control; axe finds no serious violation at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expectNoSeriousViolations(page, `the editable header at ${width} px`);
      await field(page, 'startdate').click();
      await expect(input(page, 'startdate')).toBeVisible();
      await expectNoSeriousViolations(page, `a header field in edit at ${width} px`);
      expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `no sideways scroll at ${width} px`).toBe(true);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await expect(page.getByTestId('project-header-title')).toContainText('Theirs');
      await expect(page.locator('[data-testid^="project-edit-"]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Choose a date' })).toHaveCount(0); // OWN-D67: no calendar button either
      await expect(page.getByTestId('project-header').getByRole('button')).toHaveCount(0);
      await expect(page.getByTestId('project-section-brief').getByRole('button')).toHaveCount(0);
      await expect(page.getByTestId('project-header-summary')).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
  });
});
