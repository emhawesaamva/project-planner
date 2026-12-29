// OWN-D137 (2026-12-27): six single text values open their editor when the text itself is clicked, with no Edit button: the title, the Plan brief, a filled health note
// and a set Epic of the project page, the outcome on Goals and the outcome in Settings. A link in the text is followed, a drag selects, and the keyboard has a button
// named after the field. The plan is built through the API on a database of its own; real pointer and keyboard input. Synthetic text only.
import type { Locator, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, asRole, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('ct');
test.describe.configure({ mode: 'serial' });

const KEY = 'click-text';
const LINK = 'https://example.test/spec';
const JIRA = 'https://jira.example.test';
const FORMATTED = `Opening words of the text.\n\n- a point with [the linked page](${LINK})\n- another point`;
const NOTE = `A **note** in one line, with [the linked page](${LINK}).`; // a health note holds no line break
let goalId = '';

interface Place { what: string; path: string; ready: string; id: string; name: string; words: string; stored: string; link: string | null }
/** The six places. `words` is plain text of the value (none for the Epic, whose value is its link), `link` the link inside it. */
const places = (): Place[] => [
  { what: 'title', path: `/projects/${KEY}`, ready: 'project-ready', id: 'project-edit-title', name: 'Edit Title', words: 'Click The Text', stored: 'Click The Text', link: null },
  { what: 'brief', path: `/projects/${KEY}`, ready: 'project-ready', id: 'project-edit-brief', name: 'Edit Plan brief', words: 'Opening words of the text.', stored: FORMATTED, link: LINK },
  { what: 'health note', path: `/projects/${KEY}`, ready: 'project-ready', id: 'project-edit-healthnote', name: 'Edit Health note', words: 'in one line, with', stored: NOTE, link: LINK },
  { what: 'Epic', path: `/projects/${KEY}`, ready: 'project-ready', id: 'project-edit-epic', name: 'Edit Epic', words: '', stored: 'DEMO-101', link: `${JIRA}/browse/DEMO-101` },
  { what: 'Goals outcome', path: '/goals', ready: 'goals-ready', id: `goals-edit-${goalId}`, name: 'Edit outcome of Shorter queues', words: 'Opening words of the text.', stored: FORMATTED, link: LINK },
  { what: 'Settings outcome', path: '/settings/goals', ready: 'settings-ready', id: `settings-goal-${goalId}-outcome`, name: 'Edit outcome of Shorter queues', words: 'Opening words of the text.', stored: FORMATTED, link: LINK },
];
const shown = (page: Page, place: Place) => page.getByTestId(`${place.id}-display`);
const opener = (page: Page, place: Place) => page.getByTestId(place.id);
const input = (page: Page, place: Place) => page.getByTestId(`${place.id}-input`);

async function boxOf(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('not on the page');
  return box;
}

/** A click on the words; for the Epic, on the room beside its link. */
async function clickText(page: Page, place: Place): Promise<void> {
  if (place.words) { await shown(page, place).getByText(place.words).click(); return; }
  const box = await boxOf(shown(page, place));
  await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
}

test.describe('A click on the text opens its editor (OWN-D137)', () => {
  test.beforeAll(async ({ request, entrySite, bearer }) => {
    const settings = await read<{ version: number }>(request, entrySite, bearer, '/settings');
    const headers = { authorization: `Bearer ${bearer}` };
    const reason = 'The Jira address of the synthetic site';
    const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { jiraBaseUrl: JIRA } };
    const preview = await request.post(`${entrySite.api.baseUrl}/api/v1/changes/preview`, { headers, data: { operations: [operation], reason } });
    const { previewHash } = ((await preview.json()) as { data: { previewHash: string } }).data;
    const patched = await request.patch(`${entrySite.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${settings.version}"` }, data: { jiraBaseUrl: JIRA, reason, previewHash } });
    expect(patched.status(), await patched.text()).toBe(200);
    goalId = (await write<{ id: string }>(request, entrySite, bearer, 'post', '/goals', { name: 'Shorter queues', color: '#1f6feb', outcome: FORMATTED })).id;
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Click The Text', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 5, brief: FORMATTED, healthNote: NOTE, epic: 'DEMO-101', goalIds: [goalId] });
  });

  test('OWN-D137-AC-02 [e2e] a click on the text of each of the six opens its editor with what is stored; there is no Edit button to see; the save and the focus are as before', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, '/goals', 'goals-ready'); // signs in
    const sent = writesOf(page);
    for (const place of places()) {
      await test.step(place.what, async () => {
        await visit(page, entrySite, place.path, place.ready);
        await expect(opener(page, place)).toHaveText(''); // the button shows no word
        await expect(shown(page, place)).toHaveAttribute('title', place.name);
        await expect(shown(page, place)).toHaveCSS('cursor', 'pointer');
        await clickText(page, place);
        await expect(input(page, place)).toBeFocused();
        await expect(input(page, place)).toHaveValue(place.stored);
        await page.getByTestId(`${place.id}-cancel`).click();
        await expect(opener(page, place)).toBeFocused();
      });
    }
    expect(sent).toEqual([]);
    const [, brief] = places();
    if (!brief) throw new Error('no brief');
    await visit(page, entrySite, brief.path, brief.ready);
    await clickText(page, brief);
    await input(page, brief).fill(`${FORMATTED}\n\nOne more line.`);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(shown(page, brief)).toContainText('One more line.');
    await expect(opener(page, brief)).toBeFocused();
    expect(sent).toHaveLength(1);
    expect((await read<{ brief: string }>(request, entrySite, bearer, `/projects/${KEY}`)).brief).toBe(`${FORMATTED}\n\nOne more line.`);
  });

  test('OWN-D137-AC-03 [e2e] a click on a link inside the text follows the link and opens no editor', async ({ page, context, entrySite }) => {
    await context.route(/^https:\/\/(jira\.)?example\.test\//, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Linked</title>' }));
    for (const place of places().filter((one) => one.link !== null)) {
      await test.step(place.what, async () => {
        await visit(page, entrySite, place.path, place.ready);
        const popup = page.waitForEvent('popup');
        await shown(page, place).getByRole('link').click();
        const linked = await popup;
        await expect(linked).toHaveURL(place.link ?? '');
        await linked.close();
        await expect(shown(page, place)).toBeVisible();
        await expect(input(page, place)).toHaveCount(0);
      });
    }
  });

  test('OWN-D137-AC-04 [e2e] dragging across the text selects it and opens no editor; a plain click on the selected words does', async ({ page, entrySite }) => {
    for (const place of places().filter((one) => one.words !== '')) {
      await test.step(place.what, async () => {
        await visit(page, entrySite, place.path, place.ready);
        const words = shown(page, place).getByText(place.words);
        const box = await boxOf(words);
        const y = box.y + Math.min(box.height / 2, 10);
        await page.mouse.move(box.x + 4, y);
        await page.mouse.down();
        await page.mouse.move(box.x + 70, y, { steps: 6 });
        await page.mouse.up();
        const selected = await page.evaluate<string>('window.getSelection().toString()');
        expect(selected.trim().length).toBeGreaterThan(2);
        expect(await words.innerText()).toContain(selected.trim());
        await expect(input(page, place)).toHaveCount(0);
        await page.mouse.click(box.x + 30, y); // on the words that are still selected
        await expect(input(page, place)).toBeFocused();
      });
    }
  });

  test('OWN-D137-AC-05 [e2e] by keyboard: Tab reaches a button named "Edit" and the field, its ring is drawn around the text, Enter and Space open the editor, and Esc gives the focus back', async ({ page, entrySite }) => {
    for (const place of places()) {
      await test.step(place.what, async () => {
        await visit(page, entrySite, place.path, place.ready);
        await expect(opener(page, place)).toHaveRole('button');
        await expect(opener(page, place)).toHaveAccessibleName(place.name);
        for (let presses = 0; presses < 80 && (await page.evaluate<string | null>("document.activeElement.getAttribute('data-testid')")) !== place.id; presses += 1) await page.keyboard.press('Tab');
        await expect(opener(page, place)).toBeFocused();
        await expect(opener(page, place)).toHaveCSS('outline-style', 'solid');
        const [ring, text] = [await opener(page, place).boundingBox(), await shown(page, place).boundingBox()];
        expect(Math.abs((ring?.width ?? 0) - (text?.width ?? 0))).toBeLessThanOrEqual(2);
        expect(Math.abs((ring?.height ?? 0) - (text?.height ?? 0))).toBeLessThanOrEqual(2);
        for (const key of ['Enter', 'Space']) {
          await page.keyboard.press(key);
          await expect(input(page, place), key).toBeFocused();
          await page.keyboard.press('Escape');
          await expect(input(page, place)).toHaveCount(0);
          await expect(opener(page, place), key).toBeFocused();
        }
      });
    }
  });

  test('OWN-D137-AC-06 [e2e] the heading is the one h1 with the same text before, during and after an edit of the title; the Projects table keeps its Edit button beside the title link', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Click The Text');
    await expect(heading).toHaveAccessibleName('Click The Text');
    await page.evaluate("document.querySelector('h1').seen = true"); // the same element all along: the focus and the tab title hang on it
    await heading.click();
    await expect(page.getByTestId('project-edit-title-input')).toBeFocused();
    await expect(heading).toHaveText('Click The Text');
    await expect(page.getByTestId('project-edit-title')).toHaveCount(0); // no second way in while it is open
    await page.keyboard.press('Escape');
    await expect(heading).toHaveCount(1);
    expect(await page.evaluate("document.querySelector('h1').seen")).toBe(true);
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await expect(page.getByRole('button', { name: 'Edit Title of Click The Text' })).toHaveText('Edit');
    await page.getByTestId('projects-table').getByRole('link', { name: 'Click The Text' }).click();
    await expect(page.getByTestId('project-header-title')).toHaveText('Click The Text');
  });

  test('OWN-D137-AC-07 [e2e] a role that may not write has no click and no button; axe finds no serious violation on the three pages at 1440 and 390 px, also with the focus on the text', async ({ page, entrySite }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const place of places().filter((one) => ['brief', 'Goals outcome', 'Settings outcome'].includes(one.what))) {
        await visit(page, entrySite, place.path, place.ready);
        await expectNoSeriousViolations(page, `${place.what} at ${width} px`);
        await opener(page, place).focus();
        await expectNoSeriousViolations(page, `${place.what} in focus at ${width} px`);
      }
    }
    await asRole(page, 'viewer');
    for (const place of places()) {
      await visit(page, entrySite, place.path, place.ready);
      if (place.words) await page.getByText(place.words).first().click();
      await expect(shown(page, place), place.what).toHaveCount(0);
      await expect(opener(page, place), place.what).toHaveCount(0);
      await expect(input(page, place), place.what).toHaveCount(0);
    }
  });
});
