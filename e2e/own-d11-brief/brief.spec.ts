// OWN-D11 (2026-12-15): the Plan brief is one free-text field. The project page titles the section "Plan brief" and shows the text with its line
// breaks, with no sub-labels and no internal block; the Projects card shows the same text; an empty brief reads as an empty section.
// The projects are built here through the API on a worker database of its own (`briefSite`). Synthetic text only.
import { test, expect, write, visit } from '../support/screens.ts';

const BRIEF = 'First line of the brief.\nSecond line, directly below.\nThird line.\n\nA new paragraph after a blank line.';

test.describe('The Plan brief is one text (OWN-D11)', () => {
  test('OWN-D11 [e2e] a multi-line brief shows its lines on the project page and the Projects card, under "Plan brief" with no sub-labels and no internal block', async ({ page, request, briefSite, bearer }) => {
    await write(request, briefSite, bearer, 'post', '/projects', { key: 'brief-lines', title: 'Brief Lines', lifecycle: 'active', rank: 1, startDate: '2027-02-01', sizeDays: 5, brief: BRIEF });
    await write(request, briefSite, bearer, 'post', '/projects', { key: 'brief-empty', title: 'Brief Empty', lifecycle: 'active', rank: 2, startDate: '2027-02-01', sizeDays: 5 });

    await visit(page, briefSite, '/projects/brief-lines', 'project-ready');
    const section = page.getByTestId('project-section-brief');
    await expect(section.getByRole('heading', { name: 'Plan brief' })).toBeVisible();
    // `innerText` follows the rendered line breaks: one that is collapsed to a space would fail this
    const text = await page.getByTestId('project-brief-text').innerText();
    expect(text).toContain('First line of the brief.\nSecond line, directly below.\nThird line.');
    expect(text).toContain('A new paragraph after a blank line.');
    expect(text.indexOf('Third line.')).toBeLessThan(text.indexOf('A new paragraph'));
    for (const label of ['What it is', 'Why', 'Outcome']) await expect(section.getByText(label, { exact: true })).toHaveCount(0);
    await expect(section.getByText('Internal', { exact: false })).toHaveCount(0);

    // the Projects card shows the one text where "What it is" was shown
    await visit(page, briefSite, '/projects', 'projects-ready');
    await page.getByTestId('projects-card-toggle-brief-lines').click();
    const peek = page.getByTestId('projects-peek-brief-brief-lines');
    await expect(peek).toContainText('First line of the brief.');
    expect(await peek.innerText()).toContain('First line of the brief.\nSecond line, directly below.');
    await expect(page.getByTestId('projects-peek-notes-brief-lines')).toHaveCount(0); // OWN-D34: a project has no notes field any more

    // an empty brief reads as the section's empty state
    await visit(page, briefSite, '/projects/brief-empty', 'project-ready');
    await expect(page.getByTestId('project-section-brief').getByTestId('state-empty-project-brief')).toHaveText('No plan brief yet');
  });
});
