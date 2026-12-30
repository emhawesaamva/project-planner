// Owner 2026-12-30: the server takes the characters that change the direction of a text out of every single line (OWN-D176), and nobody sees them. The form
// says so before the save, in the words of a copy, in a dialog, in a field in place and in the capacity dialog. A name is refused and Markdown keeps them:
// there the line is not shown. Synthetic values only.
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';

const test = entryTest('hc');
test.describe.configure({ mode: 'serial' });

const MARK = '\u202e';
const line = (names: string): string => `Hidden characters that cannot be saved are left out of ${names}. Every character you can see stays.`;
interface Project { title: string; summary: string | null; brief: string | null }

test('owner 2026-12-30 [e2e] a dialog names the fields that lose hidden characters while they are typed, and saves without them', async ({ page, entrySite, request, bearer }) => {
  await visit(page, entrySite, '/projects', 'projects-ready');
  await page.getByTestId('projects-button-new').click();
  const [title, summary, cut] = [page.getByTestId('project-newform-title'), page.getByTestId('project-newform-summary'), page.getByTestId('project-newform-typedcut')];
  await title.fill('Hidden one');
  await expect(cut).toHaveCount(0);
  await title.fill(`Hidden ${MARK}one`);
  await expect(cut).toHaveText(line('Title'));
  await summary.fill(`A ${MARK}line`);
  await expect(cut).toHaveText(line('Title and Summary'));
  await expectNoSeriousViolations(page, 'the New project dialog with the line about hidden characters');
  await title.fill('Hidden one');
  await expect(cut).toHaveText(line('Summary'));
  await page.getByTestId('project-newform-save').click();
  await expect(page.getByTestId('dialog-project-new')).toBeHidden();
  expect(await read<Project>(request, entrySite, bearer, '/projects/hidden-one')).toMatchObject({ title: 'Hidden one', summary: 'A line' });
});

test('owner 2026-12-30 [e2e] a field in place says it too, a single line in a large editor included; the plan brief keeps them and a name is refused', async ({ page, entrySite, request, bearer }) => {
  await visit(page, entrySite, '/projects/hidden-one', 'project-ready');
  await page.getByTestId('project-edit-summary').click();
  const [input, cut] = [page.getByTestId('project-edit-summary-input'), page.getByTestId('project-edit-summary-typedcut')];
  await expect(cut).toHaveCount(0);
  await input.fill(`Another ${MARK}line`);
  await expect(cut).toHaveText(line('Summary'));
  await expectNoSeriousViolations(page, 'a field in place with the line about hidden characters');
  await page.getByTestId('project-edit-summary-save').click();
  await expect(input).toBeHidden();
  await expect(page.getByTestId('project-edit-summary')).toHaveText('Another line');

  await page.getByTestId('project-edit-brief').press('Enter');
  await page.getByTestId('project-edit-brief-input').fill(`Brief ${MARK}text`);
  await expect(page.getByTestId('project-edit-brief-save')).toBeEnabled();
  await expect(page.getByTestId('project-edit-brief-typedcut')).toHaveCount(0);
  await page.getByTestId('project-edit-brief-save').click();
  await expect.poll(() => read<Project>(request, entrySite, bearer, '/projects/hidden-one')).toMatchObject({ summary: 'Another line', brief: `Brief ${MARK}text` });

  await page.getByTestId('project-task-add').click();
  await page.getByTestId('project-taskform-name').fill(`Task ${MARK}one`);
  await expect(page.getByTestId('project-taskform-typedcut')).toHaveCount(0);
  await page.getByTestId('project-taskform-save').click();
  await expect(page.getByTestId('project-taskform-error-name')).toHaveText(/cannot hold characters that change the direction/);
});

test('owner 2026-12-30 [e2e] a typed capacity note says it as an old one does', async ({ page, entrySite, request, bearer }) => {
  const person = await write(request, entrySite, bearer, 'post', '/people', { name: 'Synthetic Person', kind: 'team', capacity: [{ from: null, percent: 80, note: 'Agreed' }] });
  await visit(page, entrySite, `/people/${person.id}`, 'person-ready');
  await page.getByTestId('person-button-capacity').click();
  const note = page.getByTestId('dialog-capacity').getByRole('textbox', { name: /note/i }).first();
  await note.fill(`Agreed ${MARK}again`);
  await expect(page.getByTestId('person-capacityform-cut')).toHaveText(line('the note of the row from the start'));
});
