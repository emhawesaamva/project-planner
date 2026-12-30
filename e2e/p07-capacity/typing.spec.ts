// OWN-D134: the rows of the Capacity dialog are put in date order after the press that left one. That must never happen in a row being typed in: "1/1", on its way
// to 1/15/27, was once rewritten to "1/1/27" under the keyboard (seen under load; here the timer is held until the typing has begun). The plan fixture, own database.
import { discardEdit, expect, visit } from '../support/entry.ts';
import { personNamed, planTest } from './plan-site.ts';

const test = planTest('ty');

test('OWN-D134 [e2e] a date typed right after Add row stays what was typed, however late the page puts the rows in order', async ({ page, request, planSite, bearer }) => {
  const avery = await personNamed(request, planSite, bearer, 'Avery');
  await visit(page, planSite, '/workload', 'load-ready');
  await page.getByTestId(`load-button-capacity-${avery.id}`).click();
  await expect(page.getByTestId('person-capacityform')).toBeVisible();
  await page.getByTestId('person-capacityform-percent-0').click(); // Add row then leaves this row by a press
  await page.evaluate('(() => { const real = window.setTimeout; window.ppHeld = []; window.setTimeout = (run, ms, ...rest) => (ms ? real(run, ms, ...rest) : (window.ppHeld.push(run), 0)); })()');
  await page.getByTestId('person-capacityform-add').click();
  await expect(page.getByTestId('person-capacityform-from-1')).toBeFocused();
  await page.keyboard.type('1/1');
  expect(await page.evaluate<number>('window.ppHeld.length'), 'the sort is waiting').toBeGreaterThan(0);
  await page.evaluate('window.ppHeld.splice(0).forEach((run) => run())');
  await page.evaluate('new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => { resolve(null); })); })'); // what it changed is drawn
  await page.keyboard.type('5/27');
  await expect(page.getByTestId('person-capacityform-from-1')).toHaveValue('1/15/27');
  await page.getByTestId('person-capacityform-cancel').click();
  await discardEdit(page);
});
