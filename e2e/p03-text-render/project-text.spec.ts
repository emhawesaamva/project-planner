// R1-SCREENS (R1.28): P03-AC-15 on the screens that render project text in Release 1 (the project page, the Projects cards and table, the Roadmap).
// The attachment title and note are written through the API but no Release 1 screen renders them (the Attachments section is Friendly, Part 7 §4.4):
// that clause is carried to R3-COMFORT (REL-044). `summary` is not rendered by any Release 1 screen either. Worker database of its own.
import { test, expect, expectNoSeriousViolations, write, visit, armXss, expectInert, CORPUS } from '../support/screens.ts';

const [SCRIPT, IMG, SVG, IFRAME, ANCHOR, LINK] = CORPUS as [string, string, string, string, string, string];
const ALL = CORPUS.join('\n\n');

test.describe('project text rendered on the Release 1 screens', () => {
  test('P03-AC-15 [e2e] the XSS corpus posted through the API into a project title, summary, brief, health note and attachment title and note renders as inert text on the project page, the Projects cards and table and the Roadmap: window.__xss stays undefined, no dialog, no element or handler of the corpus in the DOM, no CSP violation and no request to another origin', async ({ page, site, request, bearer }) => {
    const made = await write<{ key: string; version: number }>(request, site, bearer, 'post', '/projects', {
      key: 'xss-p3', title: SCRIPT, summary: IMG, healthNote: [IFRAME, ANCHOR, LINK].join(' '), lifecycle: 'active', startDate: '2027-03-01', sizeDays: 5,
      brief: ALL,
    });
    await write(request, site, bearer, 'post', `/projects/${made.key}/attachments`, { title: SVG, url: 'https://example.test/doc', kind: 'link', note: CORPUS.join(' ') });
    const dialogs = await armXss(page);

    // the project page: title, health note and the brief, as text
    await visit(page, site, '/projects/xss-p3', 'project-ready');
    await expect(page.getByTestId('project-header-title')).toHaveText(SCRIPT);
    await expect(page.getByTestId('project-header-healthnote')).toContainText(IFRAME);
    // OWN-D34: the label is plain "Health note", with no "Internal" wording
    await expect(page.getByTestId('project-header-healthnote')).toContainText('Health note');
    await expect(page.getByTestId('project-header-healthnote')).not.toContainText('Internal');
    await expect(page.getByTestId('project-brief-text')).toContainText(IMG);
    await expectInert(page, 'project-page', dialogs);
    await expect(page.getByTestId('project-header')).toBeVisible();
    expect(await page.getByTestId('project-header').locator('script, iframe, img, [onerror], [onload], [onclick]').count()).toBe(0);
    await expectNoSeriousViolations(page, 'a project whose text holds the XSS corpus');

    // Projects: the card (unranked), its expanded body (brief facts), then the table
    await visit(page, site, '/projects', 'projects-ready');
    await expect(page.getByTestId('projects-card-xss-p3')).toContainText(SCRIPT);
    await page.getByTestId('projects-card-toggle-xss-p3').click();
    await expect(page.getByTestId('projects-peek-brief-xss-p3')).toContainText(IMG);
    await expectInert(page, 'projects-section-page', dialogs);
    await visit(page, site, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId('projects-row-xss-p3')).toContainText(SCRIPT);
    await expectInert(page, 'projects-section-page', dialogs);
    await expectNoSeriousViolations(page, 'Projects with the corpus');

    // the Roadmap draws every project in the plan, ranked or not (OWN-D22): the unranked project carries the corpus title into its label
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-label-xss-p3')).toContainText(SCRIPT);
    await expectInert(page, 'roadmap-chart', dialogs);
  });
});
