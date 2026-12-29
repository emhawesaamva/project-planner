// R1-PAGE (R1.25): the read-only project page at /projects/:key. Owns P04-AC-15, -16, -17 (display clauses), -20 and -22; the page's own states, links and
// read-only checks sit here too. The Entry clauses (R2-SCHEDULE, R2-PEOPLE), explain buttons, the mini load strip, tab wording, the Friendly clause of UI-929
// and the Edit links of UI-367 are carried. Fixed clock 2026-12-04 (UI-921). See e2e/support/project-page.ts.
import { test, expect, expectNoSeriousViolations, read, write, open, go, asViewer, asOwner, text, headers, ids, rowTexts, signedIn, FIXED_TIME } from '../support/project-page.ts';
import type { Sizing } from '../support/project-page.ts';

test.describe('Project page', () => {
  test('P04-AC-15 [e2e] the Milestones section (display clauses): "#" is plain text, the columns are #, Name, Done when, Date, Status with no owner, confirmation, actual date or resourcing (OWN-D37), a dated milestone carries the tooltip "A fixed date: the End date is never earlier than this", an undated milestone on a work project reads "No date yet", a deadline shows its type or the chip "Deadline type not set"; the latest milestone holds the End date when it drives it', async ({ page, site, request, bearer }) => {
    // data the fixture lacks, loaded through the API (Z4): an undated milestone and a deadline with no type
    const made = await write(request, site, bearer, '/projects', { key: 'omega-page', title: 'Omega Page', startDate: '2027-03-01', sizeDays: 5 });
    await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: 'Undated step' });
    await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: 'Dated step', date: '2027-03-10' });
    await write(request, site, bearer, `/projects/${made.key}/milestones`, { kind: 'deadline', name: 'Support ends', date: '2027-04-01' });
    await open(page, site, '/projects/alpha-upgrade');

    // Alpha: numbers and status. OWN-D37: no Confirmed, Owner, Actual date or Resourcing column, on milestones or deadlines
    // R2-PAGE (OWN-D57, OWN-D65): the owner's tables gain an Actions column (Edit, Delete); a viewer sees the Release 1 columns (checked at the end)
    expect(await headers(page, 'project-milestones-table')).toEqual(['#', 'Name', 'Done when', 'Date', 'Status', 'Actions']);
    expect(await headers(page, 'project-deadlines-table')).toEqual(['Name', 'Date', 'Type', 'Flags', 'Status', 'Actions']);
    expect(await text(page, 'project-milestone-1-number')).toBe('1');
    await expect(page.getByTestId('project-milestone-1-number').locator('input')).toHaveCount(0); // not editable
    expect(await text(page, 'project-milestone-1-name')).toBe('Design approved ALPHA-110');
    expect(await text(page, 'project-milestone-1-date')).toBe('Wed 2/17/27');
    await expect(page.locator('[data-testid$="-confirmed"]')).toHaveCount(0);
    await expect(page.getByTestId('project-section-milestones')).not.toContainText(/unconfirmed|❓/i);
    expect(await text(page, 'project-milestone-1-status')).toBe('⏳ Upcoming');
    expect(await text(page, 'project-milestone-2-status')).toBe('⏳ Upcoming');
    await expect(page.getByTestId('project-milestone-2-fixed')).toHaveAttribute('title', 'A fixed date: the End date is never earlier than this'); // OWN-D33: a plain hover text; the styled tooltip was clipped by the table cell
    await expect(page.getByTestId('project-milestone-2-holds')).toHaveCount(0); // Alpha's effort, not a milestone, sets its End date
    // the deadline row: its type and "Governs"; there is no key date list (OWN-D16)
    const deadlines = await rowTexts(page, 'project-deadlines-table');
    expect(deadlines).toHaveLength(1);
    expect(deadlines[0]).toContain('Vendor support ends | Wed 3/31/27 | Hard | Governs');
    await expect(page.getByRole('heading', { level: 3, name: /Key dates/ })).toHaveCount(0);
    await expect(page.getByTestId('project-keydates-table')).toHaveCount(0);

    // Gamma: the last dated milestone holds the End date (schedule.driver = milestone)
    await page.goto(`${site.api.baseUrl}/projects/gamma-hand-over`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('project-milestone-3-holds')).toHaveText('Holds the End date');
    await expect(page.getByTestId('project-milestone-1-holds')).toHaveCount(0);
    expect(await text(page, 'project-milestone-1-status')).toBe('✅ Done');

    // the loaded project: "No date yet" and "Deadline type not set"; each stands at its number (OWN-D85)
    await page.goto(`${site.api.baseUrl}/projects/omega-page`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(await text(page, 'project-milestone-1-date')).toBe('No date yet');
    expect(await text(page, 'project-milestone-2-date')).toBe('Wed 3/10/27');
    expect(await ids(page, '[data-testid="project-milestones-table"] tbody tr')).toEqual(['project-milestone-1', 'project-milestone-2']);
    await expect(page.getByTestId('project-milestone-1-fixed')).toHaveCount(0);
    const loaded = await rowTexts(page, 'project-deadlines-table');
    expect(loaded[0]).toContain('Support ends | Thu 4/1/27 | Deadline type not set');
    await expectNoSeriousViolations(page, 'a project with an undated milestone and an untyped deadline');

    // a viewer: the Release 1 columns, with no Actions column and no control in the section (OWN-D65)
    await asViewer(page);
    await go(page, site, '/projects/alpha-upgrade');
    expect(await headers(page, 'project-milestones-table')).toEqual(['#', 'Name', 'Done when', 'Date', 'Status']);
    expect(await headers(page, 'project-deadlines-table')).toEqual(['Name', 'Date', 'Type', 'Flags', 'Status']);
    expect(await text(page, 'project-milestone-1-status')).toBe('⏳ Upcoming');
    expect(await page.getByTestId('project-section-milestones').locator('button, input, select, textarea, [contenteditable]').count()).toBe(0);
    await asOwner(page);
  });

  test('P04-AC-16 [e2e] the Tasks table (display clauses): exactly four columns Name, Days, Status, Milestone; an unsized task reads "—" with the chip "Unsized: counts 0 days"; the line "Who does a task, and when, is in Jira." is gone (OWN-D43); the summary comes from plan.sizing; an event has no tasks', async ({ page, site, request, bearer }) => {
    await open(page, site, '/projects/beta-migration');
    const sizing = await read<Sizing>(request, site, bearer, '/plan/sizing/beta-migration');
    expect(await headers(page, 'project-tasks-table')).toEqual(['Name', 'Days', 'Status', 'Milestone', 'Actions']); // R2-PAGE (OWN-D57, OWN-D65): Actions for the owner; a viewer sees the four columns (checked at the end)
    const rows = await rowTexts(page, 'project-tasks-table');
    // heading rows for each milestone (Group by milestone is on), then the tasks in sort order
    expect(rows.filter((row) => !row.includes(' | '))).toEqual(['▾1. Data mapping signed off · 4 tasks', '▾2. Cutover rehearsal · 3 tasks']);
    const taskRows = [
      'Kickoff | 2 d | ✅Done | 1. Data mapping signed off',
      'Data profiling | 4 d | ⏳Not started | 1. Data mapping signed off',
      'Mapping workshop | 6 d | ▶In progress | 1. Data mapping signed off',
      'Vendor sign-off | — Unsized: counts 0 days | ⏳Not started | 1. Data mapping signed off',
      'Extract scripts BETA-220 | 10 d | ▶In progress | 2. Cutover rehearsal',
      'Post-freeze smoke test | 2 d | ⏳Not started | 2. Cutover rehearsal',
      'Cutover rehearsal run | 4 d | ⏳Not started | 2. Cutover rehearsal',
    ];
    expect(rows.filter((row) => row.includes(' | '))).toEqual(taskRows.map((row) => `${row} | EditDelete`)); // the owner's Actions cell: Edit and Delete (OWN-D65)
    await expect(page.getByTestId('project-tasks-table').getByText('Unsized: counts 0 days')).toHaveCount(1);
    await expect(page.getByTestId('project-tasks-note')).toHaveCount(0); // OWN-D43
    await expect(page.getByTestId('project-section-tasks')).not.toContainText('is in Jira');
    expect(sizing.taskSum).toBe(28);
    expect(await text(page, 'project-tasks-summary')).toBe("Σ 28 d · 2 d done · 26 d remaining The project's Scope is the sum of these days");
    await expect(page.locator('[data-testid="project-tasks-table"] a[href="https://jira.example.test/browse/BETA-220"]')).toHaveText('BETA-220'); // Jira owns the task; its key links through settings.jiraBaseUrl

    // Group by milestone off: the same tasks in order, no heading rows
    await page.getByTestId('project-tasks-group').uncheck();
    expect((await rowTexts(page, 'project-tasks-table')).every((row) => row.includes(' | '))).toBe(true);
    await expect(page.getByTestId('project-tasks-table').locator('tbody tr')).toHaveCount(7);
    await expectNoSeriousViolations(page, 'a project with tasks');

    // none, and an event
    await page.goto(`${site.api.baseUrl}/projects/alpha-upgrade`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('state-empty-project-tasks')).toHaveText('No tasks yet');
    await page.goto(`${site.api.baseUrl}/projects/eta-reporting`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('state-empty-project-tasks')).toHaveText('An event has no tasks');
    await expect(page.getByTestId('project-tasks-table')).toHaveCount(0);

    // a viewer: exactly the four Release 1 columns and no control but the display toggle (OWN-D65)
    await asViewer(page);
    await go(page, site, '/projects/beta-migration');
    expect(await headers(page, 'project-tasks-table')).toEqual(['Name', 'Days', 'Status', 'Milestone']);
    expect((await rowTexts(page, 'project-tasks-table')).filter((row) => row.includes(' | '))).toEqual(taskRows);
    expect(await page.getByTestId('project-section-tasks').locator('input, select, textarea, [contenteditable]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))).toEqual(['project-tasks-group']);
    await expect(page.getByTestId('project-section-tasks').getByRole('button').filter({ hasNotText: /▾|▸/ })).toHaveCount(0);
    await asOwner(page);
  });

  test('P04-AC-17 [e2e] the Assignments section (display clauses): Allocation % reads "50%" or the chip "No allocation", Capacity (OWN-D46) is read-only and reads "80%" for Avery and "not set, counted as 100%" for Devon, Contribution comes from plan.sizing, and there is no From or To column (OWN-D40: the dates are stored and not shown)', async ({ page, site, request, bearer }) => {
    await open(page, site, '/projects/alpha-upgrade');
    // the header facts are one summary card with a label on every fact (owner request 2026-12-16); no rank is among them (OWN-D24)
    const card = page.getByTestId('project-summary');
    await expect(card).toBeVisible();
    for (const label of ['Status', 'Health', 'Start', 'Scope', 'End date', 'Group', 'Type']) await expect(card.locator('dt', { hasText: new RegExp(`^${label}$`) }), label).toBeVisible();
    await expect(card).not.toContainText(/rank/i);
    const sizing = await read<Sizing>(request, site, bearer, '/plan/sizing/alpha-upgrade');
    expect(await headers(page, 'project-people-table')).toEqual(['Person', 'Role', 'Allocation %', 'Capacity', 'Contribution', 'Actions']); // OWN-D40: no From, no To. R2-PAGE (OWN-D57, OWN-D65): Actions (Remove) for the owner
    const id = (name: string): string => sizing.assignments.find((a) => a.name === name)?.assignmentId ?? '';
    const cell = (name: string, column: string) => text(page, `project-assignment-${id(name)}-${column}`);
    expect(await cell('Avery', 'allocation')).toBe('50%');
    expect(await cell('Avery', 'availability')).toBe('80%');
    expect(await cell('Avery', 'contribution')).toBe('40%');
    expect(await cell('Blake', 'contribution')).toBe('16%');
    expect(await cell('Devon', 'allocation')).toBe('No allocation');
    expect(await cell('Devon', 'availability')).toBe('not set, counted as 100%');
    expect(await cell('Devon', 'contribution')).toBe('—');
    const rows = await rowTexts(page, 'project-people-table');
    expect(rows[0]).toContain('Avery | Lead | 50% | 80% | 40%');
    expect(rows.join(' ')).not.toContain('project dates');
    expect(rows[2]).toContain('Devon | Tester | No allocation');
    // the section has no input, so the Availability column cannot be edited here; availability is edited in Settings (R2-PEOPLE)
    expect(await page.getByTestId('project-section-people').locator('input, select, textarea, [contenteditable]').count()).toBe(0);

    // OWN-D128: an assignment has no dates
    await page.goto(`${site.api.baseUrl}/projects/eta-reporting`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    const etaRow = (await rowTexts(page, 'project-people-table'))[0] ?? '';
    expect(etaRow).toContain('New Hire | Analyst | 20%');
    expect(etaRow).not.toMatch(/3\/1\/27|project dates/);
    expect(await headers(page, 'project-people-table')).toEqual(['Person', 'Role', 'Allocation %', 'Capacity', 'Contribution', 'Actions']);
    await expectNoSeriousViolations(page, 'the Assignments section');

    // a viewer: the Release 1 columns and nothing to edit in the section (OWN-D65)
    await asViewer(page);
    await go(page, site, '/projects/alpha-upgrade');
    expect(await headers(page, 'project-people-table')).toEqual(['Person', 'Role', 'Allocation %', 'Capacity', 'Contribution']);
    expect((await rowTexts(page, 'project-people-table'))[0]).toContain('Avery | Lead | 50% | 80% | 40%');
    expect(await page.getByTestId('project-section-people').locator('button, input, select, textarea, [contenteditable]').count()).toBe(0);
    await asOwner(page);
  });

  test('OWN-D44 [e2e] the project header shows the Epic (one Jira key) and the Projects list has an Epic column', async ({ page, site }) => {
    await open(page, site, '/projects/alpha-upgrade');
    const epic = page.getByTestId('project-header-epic');
    await expect(epic.locator('dt')).toHaveText('Epic');
    await expect(page.getByTestId('project-header-epic-ALPHA-101')).toContainText('ALPHA-101');
    await expect(page.getByTestId('project-header-refs')).toHaveCount(0);
    await page.goto(`${site.api.baseUrl}/projects/gamma-hand-over`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    // R2-PAGE (OWN-D57, OWN-D65): an empty Epic is shown to a writer, as the value to click ("No Epic"); a viewer sees no field
    await expect(page.getByTestId('project-header-epic').locator('dt')).toHaveText('Epic');
    await expect(page.getByTestId('project-header-epic').locator('dd')).toHaveText('No Epic');
    await asViewer(page);
    await go(page, site, '/projects/gamma-hand-over');
    await expect(page.getByTestId('project-header-epic')).toHaveCount(0); // no epic, no field
    await go(page, site, '/projects/alpha-upgrade');
    await expect(page.getByTestId('project-header-epic-ALPHA-101')).toContainText('ALPHA-101');
    await asOwner(page);
  });

  test('P04-AC-20 [e2e] the unit toggle changes only the days of work on the page (task days, the Σ line, the size in the panel and the header) and never a percentage or a count of working days', async ({ page, site }) => {
    await open(page, site, '/projects/beta-migration');
    expect(await text(page, 'project-tasks-summary')).toContain('Σ 28 d · 2 d done · 26 d remaining');
    const taskDays = async (): Promise<string[]> => (await page.locator('[data-testid^="project-task-"][data-testid$="-days"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    expect(await taskDays()).toEqual(['2 d', '4 d', '6 d', '— Unsized: counts 0 days', '10 d', '2 d', '4 d']);
    const percentages = async (): Promise<string[]> => [await text(page, 'project-triangle-people'), ...(await page.locator('[data-testid^="project-assignment-"][data-testid$="-allocation"]').allInnerTexts()), ...(await page.locator('[data-testid^="project-assignment-"][data-testid$="-contribution"]').allInnerTexts()), ...(await page.locator('[data-testid^="project-assignment-"][data-testid$="-availability"]').allInnerTexts())];
    const before = await percentages();
    const durationBefore = await text(page, 'project-triangle-enddate');
    // OWN-D50 and R2-PAGE (OWN-D57 build guide section 3): Beta's tasks have days, so the owner's header Scope is locked and says where it comes from
    expect(await text(page, 'project-header-scope')).toBe('Scope 28 d from the tasks: 28 days M');

    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-input-units-hours').check();
    await page.keyboard.press('Escape');
    expect(await taskDays()).toEqual(['15 h', '30 h', '45 h', '— Unsized: counts 0 days', '75 h', '15 h', '30 h']);
    expect(await text(page, 'project-tasks-summary')).toContain('Σ 210 h · 15 h done · 195 h remaining');
    expect(await text(page, 'project-triangle-scope')).toContain('210 hours of work, 195 remaining');
    expect(await text(page, 'project-header-scope')).toBe('Scope 210 h from the tasks: 210 hours M');
    expect(await percentages()).toEqual(before); // every percentage is as before
    expect(await text(page, 'project-triangle-enddate')).toBe(durationBefore); // working days stay days

    await page.getByTestId('shell-user-menu').click();
    await page.getByTestId('shell-input-units-days').check();
    await page.keyboard.press('Escape');
    expect(await taskDays()).toEqual(['2 d', '4 d', '6 d', '— Unsized: counts 0 days', '10 d', '2 d', '4 d']);
  });

  test('P04-AC-22 [e2e] an XSS corpus loaded through the API into task, milestone, assignment and dependency text renders as inert text: no script runs, no element or attribute of the corpus reaches the page, and `javascript:` links are not links', async ({ page, site, request, bearer }) => {
    const corpus = ['<script>window.__xss=1</script>', '<img src=x onerror="window.__xss=1">', '<svg onload="window.__xss=1"></svg>', '<iframe srcdoc="<script>parent.__xss=1</script>"></iframe>', '<a href="javascript:window.__xss=1">click</a>', '[x](javascript:window.__xss=1)'];
    const all = corpus.join('\n\n');
    const people = await read<{ id: string; name: string }[]>(request, site, bearer, '/people');
    const owner = people.find((p) => p.name === 'Avery')?.id ?? '';
    const made = await write(request, site, bearer, '/projects', { key: 'omega-xss', title: 'Omega XSS', startDate: '2027-03-01', sizeDays: 5 });
    const milestone = await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: corpus[0], doneWhen: all, date: '2027-03-10' });
    await write(request, site, bearer, `/projects/${made.key}/tasks`, { name: corpus[1], description: all, effortDays: 2, milestoneId: milestone.id });
    await write(request, site, bearer, `/projects/${made.key}/assignments`, { personId: owner, allocationPercent: 30, role: corpus[2] });
    const dependency = await write(request, site, bearer, `/projects/${made.key}/dependencies`, { type: 'blocker', title: corpus[3], whenNote: corpus[5], needBy: '2027-03-12', ownerText: corpus[4] });
    await page.addInitScript("window.__xss = undefined");
    let dialogs = 0;
    page.on('dialog', (dialog) => { dialogs += 1; void dialog.dismiss(); });
    await open(page, site, '/projects/omega-xss');
    await expect(page.getByTestId('project-milestone-1-name')).toContainText('<script>window.__xss=1</script>'); // shown as text
    await expect(page.getByTestId(`project-dependency-${dependency.id}-title`)).toContainText('<iframe srcdoc=');
    await expect(page.getByTestId('project-dependencies-table')).toContainText('[x](javascript:window.__xss=1)'); // the dependency's when note, as text
    await expect(page.getByTestId('project-milestones-table')).toContainText('<script>window.__xss=1</script>'); // the milestone's done-when text, as text (OWN-D14 removed the action and notes cells)
    await expect(page.getByTestId('project-tasks-table')).toContainText('<img src=x onerror="window.__xss=1">'); // the task name, as text
    await expect(page.getByTestId('project-people-table')).toContainText('<svg onload="window.__xss=1"></svg>'); // the assignment role, as text
    const page_ = page.getByTestId('project-page');
    expect(await page.evaluate("window.__xss")).toBeUndefined();
    expect(dialogs).toBe(0);
    for (const selector of ['script', 'iframe', 'svg[onload]', 'img[onerror]', 'img[src="x"]', '[onclick]', '[onerror]', '[onload]', 'a[href^="javascript:" i]', 'a[href*="javascript:" i]']) {
      expect(await page_.locator(selector).count(), selector).toBe(0);
    }
    await expectNoSeriousViolations(page, 'a project whose text holds the XSS corpus');
  });

  test('R1-PAGE UI-367 states: an event, a completed, a deferred and an unschedulable project each read as the spec words them', async ({ page, site }) => {
    // Eta: a paused event dated by hand. New Hire is on it from its start;
    // OWN-D41: the People cell carries no "People change on ..." line (before: 'No one allocated yet People change on Mon 3/1/27: the rate shown is for Fri 12/4/26')
    await open(page, site, '/projects/eta-reporting');
    expect(await text(page, 'project-triangle-scope')).toBe('Not sized: an event is dated by hand');
    expect(await text(page, 'project-triangle-enddate')).toBe('Thu 9/30/27 (entered; starts Mon 10/5/26) entered Paused: counted as if it resumes today');
    await expect(page.getByTestId('project-triangle-people')).not.toContainText(/No one allocated yet|People change|the rate shown/);
    await expect(page.getByTestId('project-triangle-change')).toHaveCount(0);
    await expect(page.getByTestId('project-triangle')).toContainText('New Hire');
    await expect(page.getByTestId('project-triangle-link-enddate')).toHaveText('Dates →');
    await expect(page.getByTestId('project-header-start')).toContainText('10/5/26 to 9/30/27');
    expect(await page.getByTestId('project-triangle').locator('input, select, textarea, [contenteditable]').count()).toBe(0);
    await expectNoSeriousViolations(page, 'an event');

    // Theta: complete, with a closure date: the actual End date
    await page.goto(`${site.api.baseUrl}/projects/theta-legacy-retire`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(await text(page, 'project-triangle-enddate')).toBe('Fri 10/30/26 (actual; started Mon 6/1/26) actual');
    await expect(page.getByTestId('project-section-triangle')).toContainText('The day the project was closed as complete');
    await expect(page.getByTestId('project-header-rank')).toHaveCount(0); // OWN-D24: no rank is shown
    await expect(page.getByTestId('state-empty-schedule-notes')).toHaveText('Not in the plan: no schedule notes');
    await expectNoSeriousViolations(page, 'a completed project');

    // Iota: deferred, so there is no schedule: the size stays, the End date is closed with its date
    await page.goto(`${site.api.baseUrl}/projects/iota-chat-pilot`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(await text(page, 'project-triangle-scope')).toBe('12 days of work');
    expect(await text(page, 'project-triangle-enddate')).toBe('—');
    await expect(page.getByTestId('project-section-triangle')).toContainText('Closed as deferred on Mon 11/2/26; no End date is calculated');
    await expect(page.getByTestId('project-people-footer')).toHaveCount(0);

    // Kappa: nothing is entered yet; each missing item is a link, in the order start, scope, people
    await page.goto(`${site.api.baseUrl}/projects/kappa-vendor-review`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('project-section-triangle')).toContainText('No schedule: missing start, scope and people');
    for (const [word, target] of [['start', 'project-field-start'], ['people', 'project-section-people']] as const) {
      await page.getByTestId(`project-triangle-missing-${word}`).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate("document.activeElement && document.activeElement.id")).toBe(target);
    }
    expect(await text(page, 'project-triangle-scope')).toBe('—');
    await expect(page.getByTestId('project-header-start')).toContainText('no start date');
    await expectNoSeriousViolations(page, 'a project that cannot be scheduled yet');
  });

  test('R1-PAGE UI-929: Gamma lists its schedule notes (OWN-D37: no person-clash note) and Theta reads "Not in the plan: no schedule notes"; the section holds no input', async ({ page, site, request, bearer }) => {
    await open(page, site, '/projects/gamma-hand-over');
    const plan = await read<{ project: { id: string }; scheduleNotes: { code: string; projectId: string | null }[] }>(request, site, bearer, '/plan/projects/gamma-hand-over');
    const own = plan.scheduleNotes.filter((note) => note.projectId === plan.project.id).map((note) => note.code);
    expect(own).toEqual(['milestone.on_weekend', 'milestone.past_not_done']); // OWN-D99: 11/27/26 is the Day After Thanksgiving; no note for finishing after its hard deadline (OWN-D4); no person clash, a milestone has no owner (OWN-D37)
    expect(await ids(page, '[data-testid="project-schedule-notes-table"] tbody td [data-testid^="project-schedule-note-"]')).toEqual(own.map((code) => `project-schedule-note-${code.replace(/\./g, '-')}`));
    const rows = await rowTexts(page, 'project-schedule-notes-table');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe('Gamma Hand-over milestone 2 (Training complete): 11/27/26 is a holiday (Day After Thanksgiving) | 2. Training complete');
    expect(rows[1]).toMatch(/^Gamma Hand-over milestone 2 \(Training complete\): dated 11\/27\/26, which has passed, and not marked done \| 2\. Training complete$/);
    expect(await page.getByTestId('project-schedule-notes').locator('input, select, textarea, [contenteditable]').count()).toBe(0);
    // the deadline reads as a date only in the panel (OWN-D4), and the milestone holds the End date
    await expect(page.getByTestId('project-section-triangle')).toContainText('Deadline Fri 1/22/27');
    await expect(page.getByTestId('project-section-triangle')).not.toContainText(/late by|to spare/i);
    await expect(page.getByTestId('project-section-triangle')).toContainText('Remaining scope ÷ people, in working days. Held to last milestone, Fri 1/29/27'); // OWN-D41
    await expect(page.getByTestId('project-triangle-link-milestones')).toHaveText('Milestones →');
    await expectNoSeriousViolations(page, 'a project with schedule notes');
  });

  test('R1-PAGE states: an unknown key reads "restricted", each panel has its own loading and error state with Retry, and the whole page has its own', async ({ page, site }) => {
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/projects/no-such-project');
    await expect(page.getByTestId('state-restricted-project')).toBeVisible();
    await expectNoSeriousViolations(page, 'the restricted state');

    // one panel fails: the rest of the page still renders (UI 4.4 States), and Retry reads again
    let failSizing = true;
    await page.route('**/api/v1/plan/sizing/**', async (route) => {
      if (failSizing) await route.fulfill({ status: 500, headers: { 'content-type': 'application/problem+json' }, body: JSON.stringify({ type: 'urn:pp:problem:internal', title: 'Something went wrong', status: 500, detail: 'Try again.', instance: '/', code: 'internal', requestId: 'req_stub0000000000000000000000' }) });
      else await route.continue();
    });
    await page.goto(`${site.api.baseUrl}/projects/alpha-upgrade`);
    await expect(page.getByTestId('state-error-project-triangle')).toBeVisible();
    await expect(page.getByTestId('state-error-project-people')).toBeVisible();
    await expect(page.getByTestId('project-section-brief')).toBeVisible();
    await expect(page.getByTestId('project-milestones-table')).toBeVisible();
    await expectNoSeriousViolations(page, 'a panel with an error');
    failSizing = false;
    await page.getByTestId('state-error-project-triangle').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('project-triangle')).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // loading: the skeleton shows (after 200 ms of waiting) until the read answers
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/plan/dependency-tracker**', async (route) => { await held; await route.continue(); });
    await page.goto(`${site.api.baseUrl}/projects/alpha-upgrade`);
    await expect(page.getByTestId('state-loading-project-dependencies')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('project-triangle')).toBeVisible(); // the other sections do not wait for it
    release();
    await expect(page.getByTestId('project-dependencies-table')).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // the project itself fails: the page-level error
    await page.route('**/api/v1/projects/alpha-upgrade?**', async (route) => { await route.fulfill({ status: 500, headers: { 'content-type': 'application/problem+json' }, body: JSON.stringify({ type: 'urn:pp:problem:internal', title: 'Something went wrong', status: 500, detail: 'Try again.', instance: '/', code: 'internal', requestId: 'req_stub0000000000000000000000' }) }); });
    await page.goto(`${site.api.baseUrl}/projects/alpha-upgrade`);
    await expect(page.getByTestId('state-error-project')).toBeVisible();
    await expect(page.getByTestId('state-error-project').getByRole('button', { name: 'Retry' })).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('R1-PAGE read-only (the Release 1 reading of the no-write rule for this page): every request is a GET, none goes to /changes, nothing on the page edits, Ctrl+Z does nothing, and the drawer parameter of a drawer that does not exist is ignored', async ({ page, site }) => {
    // R2-PAGE (OWN-D57, OWN-D65): the page is editable for the owner and a planner; the read-only page of Release 1 is what a viewer sees, so this test reads it as a viewer.
    // The owner's entry controls are counted in e2e/r2-page-checks.
    await asViewer(page);
    const sent: string[] = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) sent.push(`${request.method()} ${new URL(request.url()).pathname}`); });
    await open(page, site, '/projects/beta-migration?drawer=unknown');
    sent.length = 0; // the sign-in above is the one POST of the session; the page itself is what is measured
    await page.reload();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((line) => !line.startsWith('GET '))).toEqual([]);
    expect(sent.filter((line) => line.includes('/changes') && line !== 'GET /api/v1/changes/feed')).toEqual([]); // OWN-D17: the one change-feed check of the auto-refresh is the only /changes request
    // the only control in the page body that can be operated is the "Group by milestone" display toggle; OWN-D50: Beta's tasks have days, so the panel
    // also shows the size and the remaining days as two disabled, read-only fields ("From the tasks")
    const controls = await page.getByTestId('project-page').locator('input, select, textarea, [contenteditable]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')));
    expect(controls).toEqual(['project-size-locked-size', 'project-size-locked-remaining', 'project-tasks-group']);
    await expect(page.getByTestId('project-size-locked-size')).toBeDisabled();
    await expect(page.getByTestId('project-size-locked-remaining')).toBeDisabled();
    // no `+` button, no Edit, no menu: the page body has "Scope and End date…" (R1-SIZE, UI-365) and "Finish by…" (R3-ASSIST, UI-364: asking writes nothing; the table headers of these tables are not sortable); a viewer
    // has no "Add wait" either (OWN-D26, UI-935: the Waits form is for the owner and a planner)
    await expect(page.getByTestId('project-page').getByRole('button').filter({ hasNotText: /▾|▸/ })).toHaveText(['Scope and End date…', 'Finish by…']);
    await expect(page.locator('[data-testid^="project-edit-"]')).toHaveCount(0);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('?drawer=unknown'); // the page leaves the URL as it found it
    const count = sent.length;
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Meta+z');
    await expect(page.getByTestId('project-page')).toBeVisible();
    expect(sent).toHaveLength(count);
    await expect(page.getByTestId('toast-undo')).toHaveCount(0);
  });

  test('R1-PAGE links: a Projects card and a table row open the page, and a retired key opens the page at the current key', async ({ page, site, request, bearer }) => {
    const made = await write(request, site, bearer, '/projects', { key: 'omega-old', title: 'Omega Old Key' });
    const renamed = await request.post(`${site.api.baseUrl}/api/v1/projects/omega-old/rename-key`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': '"1"' }, data: { key: 'omega-new', reason: 'R1-PAGE e2e fixture data (synthetic)' } });
    expect(renamed.status(), await renamed.text()).toBe(200);
    expect(made.key).toBe('omega-old');
    await page.clock.setFixedTime(FIXED_TIME);
    await signedIn(page, site, '/projects?view=table');
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await page.getByTestId('projects-row-alpha-upgrade').getByRole('link', { name: 'Alpha Upgrade' }).click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(new URL(page.url()).pathname).toBe('/projects/alpha-upgrade');
    await expect(page.getByRole('heading', { level: 1, name: 'Alpha Upgrade' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Projects › Alpha Upgrade');

    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects' }).click();
    await expect(page.getByTestId('projects-ready')).toBeAttached();
    await page.getByTestId('projects-view-cards').click();
    await page.getByTestId('projects-card-link-alpha-upgrade').click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    expect(new URL(page.url()).pathname).toBe('/projects/alpha-upgrade');

    // the old key answers 308 on the API; the page shows the project and the address of its current key
    await page.goto(`${site.api.baseUrl}/projects/omega-old`);
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/projects/omega-new');
    await expect(page.getByRole('heading', { level: 1, name: 'Omega Old Key' })).toBeVisible();
  });
});
