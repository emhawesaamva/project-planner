# To do

Open items only, one line each. Remove a line when it is done.

## Waiting for the owner

- Sign off Release 4.
- Decide whether changing a person to stakeholder should still warn that it removes capacity.
- Accept or replace the MPL-2.0 and Python-2.0 build and test tools; their waivers end 2027-03-28.
- Decide what happens when the last task is marked done early with no finish day (the End date can move later).
- Decide whether completing a project proposes its End date, not today, as the closing date.
- Decide whether the Add buttons are hidden on a closed project.
- Decide whether Dated items show real days instead of months.
- Decide how double-booking is measured and shown (one person over 100% across projects).
- Decide what project rank is for: keep it, or remove the field and the `#` column.

## To build or fix

- Some dialogs say nothing while the server answers "too many requests" (they recover).
- A project that gains a schedule on the stand-in day still reads "No End date moves".
- The move strip still offers Move before the preview has answered.
- An older change cannot be undone while a newer one on the same record stands, even in other fields.
- Adding a project or person cannot be redone, because the key or name stays taken.
- The Roadmap answer is 761 KB at 120 projects (the budget is set for 50).
- Undo history lists changes with the same timestamp in id order.
- A first sizing read can wait while someone saves every second.
- Goal colours can stay default until the next page.
- Below 600 px the installation name is not shown.
- Edit wait shows two End dates (the wait's and the project's).
- A copy made by Duplicate or Split drops refused characters without a message.
- The accessibility scan does not run on Firefox (it crashes the test browser).
- After "Keep editing", a typed filter waits in the box until the field is left again.
- In a month with some work, the days after the work is done still read "paused N days".
- Clear the leftover test databases and old API processes on the development Mac.

## Not verified

- Safari and Firefox by hand, and a real screen reader.
- Archive on real data.
- The connector guide rules for split and hand-over through `apply_changes` (proved as text only).
- A filter drag released outside the window with a real mouse, and the filter by touch.

## Ideas

- Accounts, or a second password with a view-only role.
- Restricted projects (needs accounts first).
- A "Plan check" page that lists what plan health finds, with a link to each place to fix.
- Milestone order by drag and drop.
- Task order by drag and drop, with a calculated start and end per task.
- Tie tasks to calendar events.
- Notes on milestone dates.
- Project aliases and old page links.
- Paste creates missing milestones.
- "Leave from … to …" in Capacity.
- Show what was completed in a quarter, on Quarters or Goals.
- The Pause dialog names the projects that wait.
- Resume offers new dates for passed milestones.
- Earlier start in Finish by says when an incoming dependency cannot be ready.
- Titles instead of keys in previews.
- Overdue dependencies on Home.
