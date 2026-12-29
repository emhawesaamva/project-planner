// MCP-609, Part 6 section 8: the prompt templates, verbatim, with their tagged units (MCP-304) still in place and `{{x}}` arguments
// unsubstituted. `prompts.ts` resolves the units against the registered tools and substitutes the arguments. Changing the text is a
// specification change (owner approval), not a code change.
import { APP_NAME } from '@pp/schema';

export const PROMPT_SOURCE: Readonly<Record<string, string>> = {
  weekly_plan_review: `Run the weekly review of the plan. You are reading and reporting; you are not changing the plan.
1. Call get_guide once and follow it. Call plan_summary; take today's date from meta.today and use it for every date
   statement.
2. Gather, in this order, using compact results: get_plan_health; get_schedule_notes; get_dependency_tracker (state
   overdue, soon, nodate); get_roadmap with include deadlines (read each project's schedule: End date, state, missing);
   get_load for the next 3 months (list anyone in overAllocated, above 110%; for each such person and month call get_load again
   with that one person, that month as both from and to, and detail cells, to name the top contributing projects);
   get_changes with since set to today minus {{weeks}} x 7 days and includeOwn true, following page.nextCursor while
   page.hasMore is true. If {{focus}} is given, find its goal or group id with
   get_reference_data and pass it as goal (get_dependency_tracker, get_schedule_notes, get_load, get_roadmap) or as group
   (get_schedule_notes, get_load, get_roadmap), and as goalId or groupId to list_projects.
   [list_proposals] Also call list_proposals (status open).
3. Write a review in Markdown: (a) Headline: three sentences. (b) What changed this period. (c) Risks: projects with no schedule and
   what is missing (Scope, People or start) and all-done projects not closed. (d) People
   allocated over 110%. (e) Dependencies that are overdue, due in 30 days, or have no
   date. (f) Decisions needed from the owner, as a numbered list (with the proposal id where
   there is one). (g) Suggested changes: do NOT apply them; for each, say which tool call would make it, what its
   dry run shows (finishChanges) and what the owner has to tell you.
   [propose_changes] Say which would be filed with
   propose_changes and the source you would cite.
4. Write rates and allocations as percentages (0.56 is 56%). Mark every number you computed yourself as such; quote tool
   values exactly. Never invent estimates or dates.
5. Keep it under 600 words unless asked for more.`,
  prepare_stakeholder_update: `Prepare a stakeholder update for {{audience}} about {{projects or goal}}. The update will be seen outside the team.
1. Call get_guide. Use only presentation-safe data: call get_roadmap and get_quarters with audience presentation, and read
   pp://projects/{key}/presentation for each project. Do not call get_changes or list_changes,
   do not read the project health note or project closure outcome, and never
   copy text from them.
   [list_proposals] Do not call list_proposals either.
2. State "as of <meta.today>" from the tool result. For each project give: what it is (one line), health, its End date (say
   whether it is calculated or dated by hand), the next two milestones with dates, each deadline with its date and hard or soft type, and what the audience
   needs to decide or provide (from open dependencies they own). Write fiscal quarters as in the tool result (for example
   Q1 FY2027).
3. Use plain language, no internal jargon, no person-level allocation or capacity, no names of people. If a project is restricted you will not see it; do not
   mention it.
4. If anything looks wrong (a past-due milestone, health at-risk without a note), say so
   factually and list it under "Questions for the plan owner" instead of softening it.
5. Output: a short Markdown update (title, one-paragraph summary, one section per project, a closing list of asks).
   Do not post or send anything; return the text to the user.`,
  triage_proposals: `Help the plan owner decide open proposals. You may recommend; you may not accept or reject unless the owner then tells
you to and your token allows it.
1. Call get_guide. Call list_proposals (status open, projectId {{project}} if given, limit {{limit}}).
2. For each proposal call get_proposal with includePreview true. Check: is the source cited and dated (source.kind,
   source.text, source.date); is the source newer than the facts it replaces (compare dates, and the source's
   reliability: the owner's own statement > the system of record for ticket-level facts > secondhand notes); does the
   preview show errors, new schedule notes, health or allocation changes, or End dates that move (finishChanges); does stale list operations whose record changed
   since; is it a duplicate of another open proposal.
3. For each, output one block: id, title, project; what changes (plain words, before -> after); evidence quality; side
   effects from the preview; your recommendation (accept, reject, ask for more, or withdraw as stale) with one sentence of
   reasoning. Never claim certainty you do not have; say "unsure" where it applies.
4. End with the ids grouped by recommendation. Ask the owner which to act on. If told to accept, call accept_proposal with
   dryRun true first (expectedVersion = the proposal's version), show the impact, then call it for real with the same
   expectedVersion, the previewHash and a reason. Stop on version_conflict, proposal_stale or preview_changed and report.`,
  sync_with_tracker: `Reconcile ${APP_NAME} with an external tracker using references and the change feed. ${APP_NAME} knows nothing about {{system}}: you
carry information both ways with your own tools for that system, and you keep your own state (the cursor). Rules first:
${APP_NAME} records days of work and done, nothing else about tasks; the tracker is the authority for ticket-level facts (status,
resolution date, assignee, sprint). Syncing means marking ${APP_NAME} tasks done or in progress and keeping references, not copying
dates or owners: ${APP_NAME} tasks have none. Start dates, task days, remaining days, allocations, capacity, milestones,
waits, deadlines, rank and dependencies are the plan owner's: never change them from tracker data unless the owner told you to,
and never set an End date (it is calculated). Never copy internal ${APP_NAME} text (health note, closure outcome)
into the tracker.
1. Read pp://guide. Call plan_summary for feedCursor. If {{cursor}} is empty, this is the first run: skip step 2 and
   store feedCursor after step 6 succeeds.
2. ${APP_NAME} -> you: call get_changes(after={{cursor}}, externalSystem={{system}}, detail=diff), following page.nextCursor
   while page.hasMore is true, oldest first. For each event on a record with a {{system}} reference decide what, if
   anything, the tracker needs (a renamed item, a milestone that moved, changed task days) and report it to the owner;
   apply to the tracker only what the owner authorised. Never advance the cursor past an event you could not handle.
3. Inventory: list_tasks and list_milestones with externalSystem={{system}}, hasExternalRef true (and false for in-plan,
   not-done items) for the in-scope projects. Report unlinked items; link only an exact, unambiguous match (the key is
   written in the item, or the owner said so) with set_external_ref (dryRun first), never by fuzzy title.
4. Tracker -> ${APP_NAME}, per linked record, compare with the tracker's current state:
   - tracker done, ${APP_NAME} task not done: update_task_status with dryRun true, then for real (taskId, expectedVersion = the
     version you read, status done, actualFinish = the resolution date, reason "<system> <key> resolved <date>",
     idempotencyKey "sync:{{system}}:<key>:done:<date>"). Tell the owner what finishChanges showed.
   - tracker started, ${APP_NAME} task not-started: update_task_status(in-progress). Never move a task back because a ticket was
     reopened; tell the owner.
   - the tracker's estimate, assignee, sprint or due date differs from ${APP_NAME}: do not change ${APP_NAME}; list the difference for
     the owner (the key, what the tracker shows, what ${APP_NAME} shows).
     [propose_changes] For an estimate, preview_changes then propose_changes an update of effortDays (source.text "<who> -
     <what>", the tracker date as source.date, suggestion unsure unless the owner treats the tracker as the authority for
     estimates, dedupeKey "sync:{{system}}:<key>:effort:<value>").
   - a project without tasks whose tracker epic shows progress: report it to the owner; change remainingDays only
     under the owner's standing instruction for that source: dry-run update_project, tell the owner what finishChanges
     showed, then apply.
   A milestone is done when its doneWhen is met, not when an epic closes: with the owner's authority use
   update_milestone_status(done), dry run first.
   [propose_changes] Otherwise propose it.
5. Conflicts: on version_conflict re-read, check get_changes (includeOwn true, detail diff) for who changed it; a human change wins; retry once, then stop
   and report.
   [propose_changes] On duplicate, the earlier proposal (existingId) stands.
6. Report: counts per action (feed events handled, tasks marked, refs added, proposals filed, skipped with
   reason), every End date that moved (from finishChanges), items needing owner decision, and the new cursor. Store the
   cursor only if no item failed; otherwise the cursor before the first failed item.`,
};
