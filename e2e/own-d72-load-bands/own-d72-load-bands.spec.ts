// OWN-D72 (2026-12-22): the load table on Workload is coloured by six bands: under 75% light grey, 75 to 90% light blue, 90 to 110% green, 110 to 130% pastel yellow,
// 130 to 150% pastel orange, 150% and more red; an empty cell is white. Over-allocated is above 110% (OWN-D74, was above 100%): a green cell, 105% or exactly 110%, is not
// over-allocated; a yellow one (112%) is, says so in its accessible name and counts in "People over 110%". The plan is built through the API on a database of its own: an event carries its allocations on every one of its days,
// so two events over the same full months give exact percentages. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('hb');

interface Load { bands: number[]; months: { ym: string }[]; rows: { personId: string; allocated: number[]; band: string[]; over: boolean[] }[] }

const INK = 'rgb(11, 11, 11)';
const CASES = [
  { name: 'Ada Light', first: 50, second: null, figure: 50, band: 'light', fill: 'rgb(222, 222, 217)', ink: INK, words: 'under 75%', over: false },
  { name: 'Ben Under', first: 80, second: null, figure: 80, band: 'under', fill: 'rgb(158, 197, 244)', ink: INK, words: '75% to 90%', over: false },
  { name: 'Cal Full', first: 100, second: null, figure: 100, band: 'full', fill: 'rgb(157, 208, 167)', ink: INK, words: '90% to 110%', over: false },
  { name: 'Dee Full', first: 100, second: 5, figure: 105, band: 'full', fill: 'rgb(157, 208, 167)', ink: INK, words: '90% to 110%', over: false },
  { name: 'Dot Edge', first: 100, second: 10, figure: 110, band: 'full', fill: 'rgb(157, 208, 167)', ink: INK, words: '90% to 110%', over: false },
  { name: 'Edi Heavy', first: 100, second: 10.3, figure: 110.3, band: 'heavy', fill: 'rgb(251, 233, 160)', ink: INK, words: '110% to 130%', over: true }, // owner 2026-12-30: never "110%" when over
  { name: 'Eda Heavy', first: 100, second: 12, figure: 112, band: 'heavy', fill: 'rgb(251, 233, 160)', ink: INK, words: '110% to 130%', over: true },
  { name: 'Eli Heavy', first: 100, second: 20, figure: 120, band: 'heavy', fill: 'rgb(251, 233, 160)', ink: INK, words: '110% to 130%', over: true },
  { name: 'Fay Over', first: 100, second: 40, figure: 140, band: 'over', fill: 'rgb(247, 178, 122)', ink: INK, words: '130% to 150%', over: true },
  { name: 'Gus Critical', first: 100, second: 60, figure: 160, band: 'critical', fill: 'rgb(196, 52, 52)', ink: 'rgb(255, 255, 255)', words: '150% or more', over: true },
] as const;

test.describe('The six load bands (OWN-D72)', () => {
  test('OWN-D72 [e2e] the legend shows the six bands with their colours; a cell of every band has its data-band, fill, text colour and accessible name; an empty cell is white; 105% and 110% are green and not over-allocated, 112% is (OWN-D74)', async ({ page, request, entrySite, bearer }) => {
    for (const [key, title] of [['bands-first', 'Bands First'], ['bands-second', 'Bands Second']]) {
      await write(request, entrySite, bearer, 'post', '/projects', { key, title, type: 'event', startDate: '2027-01-01', finishDate: '2027-02-28', lifecycle: 'active' });
    }
    const ids: string[] = [];
    for (const item of CASES) {
      const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: item.name, kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
      ids.push(person.id);
      await write(request, entrySite, bearer, 'post', '/projects/bands-first/assignments', { personId: person.id, allocationPercent: item.first });
      if (item.second !== null) await write(request, entrySite, bearer, 'post', '/projects/bands-second/assignments', { personId: person.id, allocationPercent: item.second });
    }

    // the server decides the bands, from the five default thresholds
    const load = await read<Load>(request, entrySite, bearer, '/plan/load');
    expect(load.bands).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]);
    const january = load.months.findIndex((month) => month.ym === '2027-01');
    for (const [index, item] of CASES.entries()) {
      const row = load.rows.find((candidate) => candidate.personId === ids[index]);
      expect(row?.allocated[january], item.name).toBeCloseTo(item.figure, 9);
      expect([row?.band[january], row?.over[january]], item.name).toEqual([item.band, item.over]);
    }

    await visit(page, entrySite, '/workload', 'load-ready');
    const legend = page.getByTestId('load-legend').locator('li');
    await expect(legend).toHaveText(['Under 75%', '75–90%', '90–110%', '110–130%', '130–150%', 'Over 150%']);
    const fills = [...new Set(CASES.map((item) => item.fill))];
    for (const [index, fill] of fills.entries()) await expect(legend.nth(index).locator('.swatch')).toHaveCSS('background-color', fill);

    for (const [index, item] of CASES.entries()) {
      const cell = page.getByTestId(`load-cell-${ids[index]}-2027-01`);
      await expect(cell).toHaveText(`${item.figure}%`);
      await expect(cell).toHaveAttribute('data-band', item.band);
      await expect(cell).toHaveCSS('background-color', item.fill);
      await expect(cell).toHaveCSS('color', item.ink);
      await expect(cell).toHaveAccessibleName(`${item.name}, Jan 27: ${item.figure}% allocated, ${item.words}${item.over ? ', over-allocated' : ''}`);
      // December: no assignment yet, the plain surface
      const empty = page.getByTestId(`load-cell-${ids[index]}-2026-12`);
      await expect(empty).toHaveText('—');
      await expect(empty).toHaveAttribute('data-band', 'none');
      await expect(empty).toHaveCSS('background-color', 'rgb(252, 252, 251)');
    }

    // OWN-D74: 110.3, 112, 120, 140 and 160 are over 110%; 100, 105 and 110 are not
    await expect(page.getByTestId('load-heatmap').locator('tfoot th')).toHaveText('People over 110%');
    await expect(page.getByTestId('load-over-2027-01')).toHaveAttribute('data-count', '5');
    await expect(page.getByTestId('load-over-2026-12')).toHaveAttribute('data-count', '0');
    await expectNoSeriousViolations(page, 'Workload with a cell in every load band');

    // owner 2026-12-30: a filter that leaves projects out narrows the numbers; the colours, the over-allocation and the count stay those of the whole load, and the page says so
    await expect(page.getByTestId('load-filter-note')).toHaveCount(0);
    await visit(page, entrySite, '/workload?q=Second', 'load-ready');
    await expect(page.getByTestId('load-filter-note')).toHaveText("The numbers are for the projects shown. The colours and the count of people over 110% are for all of each person's work.");
    for (const [index, item] of CASES.entries()) {
      const cell = page.getByTestId(`load-cell-${ids[index]}-2027-01`);
      const part = Math.round(item.second ?? 0);
      await expect(cell).toHaveText(`${part}%`);
      await expect(cell).toHaveAttribute('data-band', item.band);
      await expect(cell).toHaveAccessibleName(`${item.name}, Jan 27: ${part}% allocated on the projects shown, ${item.figure}% in all, ${item.words}${item.over ? ', over-allocated' : ''}`);
    }
    await expect(page.getByTestId('load-over-2027-01')).toHaveAttribute('data-count', '5');
    await expect(page.getByTestId('load-chart-caption')).toHaveText('Project work on the projects shown, all people');
    await page.getByTestId(`load-cell-${ids.at(-1)}-2027-01`).click();
    await expect(page.getByTestId('load-popover-allocated')).toHaveText('60% of their available working days, on the projects shown');
    await expect(page.getByTestId('load-popover-whole-load')).toHaveText('160% of their available working days, on all their projects: over-allocated');
    await expect(page.locator('[data-testid^="load-popover-item-"]')).toHaveCount(1);
    await expect(page.getByTestId('load-popover-share-bands-second')).toHaveText('60% of their available working days in Jan 27');
    await expectNoSeriousViolations(page, 'Workload with a project filter and a drawer open');
  });
});
