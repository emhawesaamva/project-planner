// R1-SCREENS (R1.28): P02-AC-13 and the Read clause of P02-AC-24 on the screens that render P2 text in Release 1. Worker database of its own
// (e2e/support/screens.ts). Carried: group and calendar-window descriptions (no Release 1 screen renders them: R2-REFDATA,
// R2-PEOPLE, R3-COMFORT, REL-044). The Entry clause of P02-AC-24 (the mark before submit and the server's 422) is OWN-D126 (R2-FORMS).
import { test, expect, expectNoSeriousViolations, read, write, visit, armXss, expectInert, CORPUS } from '../support/screens.ts';

const [SCRIPT, IMG, SVG, IFRAME, ANCHOR] = CORPUS as [string, string, string, string, string];
const ALL = CORPUS.join('\n\n');

test.describe('P2 text rendered on the Release 1 screens', () => {
  test('P02-AC-13 [e2e] the XSS corpus posted through the API into people, goal, group, event and settings text renders as inert text on Goals, Roadmap, Projects and Load: window.__xss stays undefined, no dialog, no element or handler of the corpus in the DOM, no CSP violation and no request to another origin', async ({ page, site, request, bearer }) => {
    const goal = await write<{ id: string }>(request, site, bearer, 'post', '/goals', { name: SCRIPT, color: '#2a78d6', outcome: ALL });
    const group = await write<{ id: string }>(request, site, bearer, 'post', '/groups', { name: IMG, description: SVG });
    const person = await write<{ id: string }>(request, site, bearer, 'post', '/people', { name: SVG, kind: 'team' });
    await write(request, site, bearer, 'post', '/events', { name: IFRAME, kind: 'freeze', start: '2027-01-11', finish: '2027-01-15', scope: 'all', description: ALL });
    const project = await write<{ key: string }>(request, site, bearer, 'post', '/projects', {
      key: 'xss-host', title: 'XSS host', lifecycle: 'active', rank: 10, goalIds: [goal.id], groupId: group.id, startDate: '2027-03-01', sizeDays: 5,
    });
    await write(request, site, bearer, 'post', `/projects/${project.key}/assignments`, { personId: person.id, allocationPercent: 40 });
    // a token settings change is class C: `changes.preview` first, then its `previewHash` (Z13, API-168)
    const current = await read<{ version: number }>(request, site, bearer, '/settings');
    const reason = 'R1-SCREENS e2e fixture data (synthetic)';
    const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: current.version, data: { installationName: ANCHOR } };
    const preview = await request.post(`${site.api.baseUrl}/api/v1/changes/preview`, { headers: { authorization: `Bearer ${bearer}` }, data: { operations: [operation], reason } });
    expect(preview.status()).toBe(200);
    const previewHash = ((await preview.json()) as { data: { previewHash: string } }).data.previewHash;
    const settings = await write<{ version: number }>(request, site, bearer, 'patch', '/settings', { installationName: ANCHOR, previewHash }, current.version);
    expect(settings.version).toBeGreaterThan(0);
    const dialogs = await armXss(page);

    // Goals: the goal name and its outcome (Markdown) as text
    await visit(page, site, '/goals', 'goals-ready');
    await expect(page.getByTestId(`goals-card-${goal.id}`)).toContainText(SCRIPT);
    await expect(page.getByTestId(`goals-outcome-${goal.id}`)).toContainText(IMG);
    await expect(page.getByTestId(`goals-outcome-${goal.id}`)).toContainText(IFRAME);
    await expect(page.getByTestId('shell-installation')).toContainText(ANCHOR); // the installation name, in the header, as text
    await expect(page.getByTestId('shell-title')).toContainText('Project Planner');
    await expectInert(page, 'goals-section-page', dialogs);
    await expectNoSeriousViolations(page, 'Goals with the corpus');

    // Load: the person's name
    await visit(page, site, '/workload', 'load-ready');
    await expect(page.getByTestId('load-section-page').or(page.locator('main')).first()).toContainText(SVG);
    await expectInert(page, 'load-section-page', dialogs);

    // Roadmap: the group heading, the calendar-window name (an attribute and an accessible name, never markup), the goal name in the legend
    await visit(page, site, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-chart')).toContainText(IMG);
    expect(await page.locator('[data-testid^="roadmap-band-"]').evaluateAll((nodes, name) => nodes.filter((node) => node.getAttribute('data-name') === name).length, IFRAME)).toBe(1); // the calendar window's name: an attribute and a title, never markup
    await expectInert(page, 'roadmap-chart', dialogs);

    // Projects: group heading and goal chip in the cards, then the table
    await visit(page, site, '/projects', 'projects-ready');
    await expect(page.getByTestId('projects-card-xss-host')).toContainText(SCRIPT);
    await expectInert(page, 'projects-section-page', dialogs);
    await visit(page, site, '/projects?view=table&groupBy=goal', 'projects-ready');
    await expect(page.getByTestId('projects-row-xss-host')).toBeVisible();
    await expectInert(page, 'projects-section-page', dialogs);
    await expectNoSeriousViolations(page, 'Projects with the corpus');
  });

  test('P02-AC-24 [e2e] text shaped like a secret typed into a goal outcome is marked before it is sent, and a 422 of the server is said at that field in the same words, neither repeating it; the UI-917 seeded strings in a goal outcome render as literal text, plain text [x], a link [image: a] and an inert span.wiki-chip; no script, img, iframe or on* attribute exists in the DOM and external links carry rel="noopener noreferrer nofollow" and target="_blank"', async ({ page, site, request, bearer }) => {
    const seeded = ['<script>alert(1)</script>', '[x](javascript:alert(1))', '![a](https://example.test/p.png)', '[[Alpha Upgrade]]'].join('\n\n'); // one paragraph each: a raw HTML line would swallow the rest of its line (CommonMark)
    const goal = await write<{ id: string }>(request, site, bearer, 'post', '/goals', { name: 'UI-917 seeded', color: '#eb6834', outcome: seeded });
    const dialogs = await armXss(page);
    await visit(page, site, '/goals', 'goals-ready');
    const outcome = page.getByTestId(`goals-outcome-${goal.id}`);
    await expect(outcome).toContainText('<script>alert(1)</script>'); // literal text
    await expect(outcome).toContainText('[x]'); // the unsafe link is plain text
    await expect(outcome.locator('a[href^="javascript:" i]')).toHaveCount(0);
    const image = outcome.locator('a', { hasText: '[image: a]' });
    await expect(image).toHaveCount(1); // the image is a link, never an <img>
    await expect(image).toHaveAttribute('href', 'https://example.test/p.png');
    await expect(image).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(image).toHaveAttribute('target', '_blank');
    const chip = outcome.locator('span.wiki-chip');
    await expect(chip).toHaveText('Alpha Upgrade'); // an inert chip
    expect(await chip.evaluate((node) => node.closest('a') === null && node.tagName)).toBe('SPAN');
    for (const selector of ['script', 'img', 'iframe', '[onclick]', '[onerror]', '[onload]']) expect(await outcome.locator(selector).count(), selector).toBe(0);
    expect(await outcome.locator('*').evaluateAll((nodes) => nodes.filter((node) => [...node.attributes].some((a) => a.name.startsWith('on'))).length)).toBe(0);
    await expectInert(page, 'goals-section-page', dialogs);

    // Entry clause: marked while typed, Save off, nothing sent
    const shaped = ['123', '45', '6789'].join('-');
    const words = 'This text looks like a number shaped like a Social Security number. Remove it and save again.';
    const id = `goals-edit-${goal.id}`;
    const sent: string[] = [];
    page.on('request', (one) => { if (one.method() !== 'GET') sent.push(`${one.method()} ${new URL(one.url()).pathname}`); });
    const before = await read<{ outcome: string }>(request, site, bearer, `/goals/${goal.id}`);
    await page.getByTestId(`goals-outcome-${goal.id}`).getByText('<script>alert(1)</script>').click(); // the words, not one of the links
    await page.getByTestId(`${id}-input`).fill(`Call ${shaped} about it.`);
    await expect(page.getByTestId(`${id}-error`)).toHaveText(words);
    await expect(page.getByTestId(`${id}-input`)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId(`${id}-save`)).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expectNoSeriousViolations(page, 'a marked outcome');
    expect(sent).toEqual([]);

    // the server has the last word: clean text leaves the page, the request is changed on the way, and the real API refuses it
    await page.getByTestId(`${id}-input`).fill('Call the vendor about it.');
    await expect(page.getByTestId(`${id}-error`)).toHaveCount(0);
    await page.route(`**/api/v1/goals/${goal.id}`, (route) => (route.request().method() === 'PATCH' ? route.continue({ postData: JSON.stringify({ outcome: `Call ${shaped} about it.` }) }) : route.continue()));
    const answered = page.waitForResponse((response) => response.request().method() === 'PATCH');
    await page.getByTestId(`${id}-save`).click();
    const answer = await answered;
    expect(answer.status()).toBe(422);
    const refusal = await answer.text();
    expect(JSON.parse(refusal)).toMatchObject({ code: 'sensitive_content', errors: [{ path: '/operations/0/data/outcome', code: 'ssn_shaped' }] });
    expect(refusal).not.toContain(shaped);
    await expect(page.getByTestId(`${id}-error`)).toHaveText(words);
    await expect(page.getByTestId(`${id}-input`)).toHaveValue('Call the vendor about it.'); // still in edit
    await page.unroute(`**/api/v1/goals/${goal.id}`);
    expect((await read<{ outcome: string }>(request, site, bearer, `/goals/${goal.id}`)).outcome).toBe(before.outcome);
  });
});
