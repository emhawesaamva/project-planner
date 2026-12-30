export interface paths {
    "/assignments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query assignments across projects
         * @description The filters of `assignments.list` plus `projectId` and `role`. `?personId=...` is everything a person is assigned to.
         */
        get: operations["assignments.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/assignments/{assignmentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one assignment
         * @description The assignment with its version.
         */
        get: operations["assignments.get"];
        put?: never;
        post?: never;
        /**
         * Delete an assignment
         * @description A hard delete; the audit record keeps the prior document. A token needs a `reason` (query parameter).
         */
        delete: operations["assignments.delete"];
        options?: never;
        head?: never;
        /**
         * Change an assignment
         * @description Patches the assignment; the rules of `assignments.create` apply to the result. `projectId` never changes (422 `immutable_field`). A token needs a `reason`.
         */
        patch: operations["assignments.update"];
        trace?: never;
    };
    "/attachments/{attachmentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one attachment
         * @description The attachment with its version. `note` is omitted under presentation.
         */
        get: operations["attachments.get"];
        put?: never;
        post?: never;
        /**
         * Remove an attachment
         * @description Removes the link record. A token needs a `reason` (query parameter).
         */
        delete: operations["attachments.delete"];
        options?: never;
        head?: never;
        /**
         * Change an attachment
         * @description Patches `title`, `url`, `kind` or `note`. The project cannot be changed.
         */
        patch: operations["attachments.update"];
        trace?: never;
    };
    "/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query the audit trail (diagnosis)
         * @description Audit records newest first (`sort=-at`; `at` is the only sort key), for diagnosis over REST only: there is no screen and no MCP tool, and no operation writes, updates or deletes a record. Filters `entityType`, `entityId`, `projectId`, `actorId` (`me` is the caller), `tokenId`, `channel`, `excludeChannel`, `action`, `changeSetId`, `requestId`, `proposalId`, `hasReason` (`true`: a reason was given), `includeCascade` (default true; `false` drops the records written as side effects of another change) and `at` (with `.gte` and `.lte`). A record is visible only when its project is visible to the caller; records with no project (users, tokens, settings, sign-in) are for the owner only. With `compact=true` every string inside a `before` or `after` value longer than 200 characters is shortened. Never part of the presentation audience (403) and never read by the viewer role (403).
         */
        get: operations["audit.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/audit/{auditId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one audit record (diagnosis)
         * @description One audit record by id. A record the caller may not see is 404, as if it did not exist. REST only. Never part of the presentation audience (403).
         */
        get: operations["audit.get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Sign in with the web password
         * @description Compares the password with `PP_APP_PASSWORD` in constant time. On success a server-side session is created and the response is 204 with the session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` over https). Any failure is the same 401 `invalid_credentials`. After 10 failures from one address in 15 minutes the address is answered 429 `rate_limited` for 15 minutes. Read the CSRF token with `auth.session`.
         */
        post: operations["auth.login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Sign out
         * @description Deletes the session row and clears the cookie; the old cookie is 401 afterwards. Send `{}` as the body. Cookie writes need the `X-PP-CSRF` header.
         */
        post: operations["auth.logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the current session
         * @description Returns `{ authenticated, user?, csrf? }`. `csrf` is the value for the `X-PP-CSRF` header of every write made with the cookie. Public: with no valid session the answer is `authenticated: false`. The API token cannot call it (403 `session_required`).
         */
        get: operations["auth.session"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List change sets
         * @description Change sets newest first (`sort=-at`; `at` is the only sort key), in the order they were committed: of two writes that overlapped, or of one instant, the one committed later comes first. Filters `actorId`, `tokenId`, `channel`, `projectId` (an id), `proposalId`, `at` (with `.gte` and `.lte`) and `undoable=true`, which keeps the change sets `changes.undo` may still consider: not undone, not an undo, not a migration run (version and reference blockers are checked by the undo itself). `expand=labels` adds to each of the `entities` its `label` (the name after the change, before it for a delete; an allocation is named for the person it had in that change; null when it is not known), `labelBefore` (only when the change moved an allocation from one person to another: who had it before), `projectKey`, `projectTitle` and `changedPaths` (JSON pointers; empty for a create or a delete); an update of a project that changed its lifecycle or archived it also has `lifecycle` or `archived` with the value `before` and `after` (absent when the audit does not hold them). Never part of the presentation audience (403).
         */
        get: operations["changes.list"];
        put?: never;
        /**
         * Apply a change set
         * @description Applies 1 to 500 operations atomically (all or nothing). A later operation may name a record created earlier as `"@tempId"`. `previewHash` (from `changes.preview`) is checked against the request on current data: a different hash is 409 `preview_changed` and nothing is written. A `settings` operation, a project or person delete, the restore form and the archive form of a project (`update` with `archived`, OWN-D148) are refused whole with 403 `entity_not_allowed`; an operation on an archived project or on anything it holds is refused with 422 `project.archived`; `visibility` and `restrictedTo` need a session (403 `session_required`). A token needs a `reason` of 5 to 500 characters. Send an `Idempotency-Key`.
         */
        post: operations["changes.apply"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes/feed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the change feed
         * @description Change sets in ascending commit order, for a consumer that must see every one (API-144). `after` is a feed cursor or the literal `start` or `latest`; `since` (a plan date) is used only when `after` is absent; with neither the call behaves as `after=latest` and returns no items. `page.nextCursor` is never null: persist it after each page; `hasMore` says whether to call again at once. Delivery is at-least-once: de-duplicate by `(changeSetId, entityId)`. `projectId` and `entityType` are lists, `externalSystem` keeps entities that carry a reference of that system, `includeOwn=false` (the default) omits the change sets of the caller's own channel (simple access mode: `ui` for a session, `api` for a bearer token, `mcp` for the hub). `detail` is `fields` (changed paths), `diff` (values over 200 characters shortened) or `none`. Filters drop entities and items but the cursor advances past them. Never part of the presentation audience (403).
         */
        get: operations["changes.feed"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Preview a change set
         * @description Applies the operations to the current data without writing anything and returns the validation members of `ChangePreview`: `valid`, `errors`, `warnings`, `results`, `records`, `idMap`, `sideEffects`, `requiredScopes` and the `previewHash` that `changes.apply` accepts. `valid: false` is still 200; a malformed list is 422 and a stale `expectedVersion` is 409. `impact` is the engine before-and-after of the change (finish changes, schedule notes, health, tracker counts, load cells with whether each is over-allocated before and after, project work, size bands; API-141, API-188), null when `valid` is false. The schedule notes, the health and the load cells cover every month in which anyone has load, not only the default window. `expand=load` adds `impact.loadAfter`: what the change makes of the lines of `plan.load` in the default window (the cells that differ, with their new or changed lines and pauses and the ones that are gone; anything else stays as `plan.load` gives it). `settings` operations, project and person deletes, the restore form and the archive form of a project (`update` with `archived`, OWN-D148) may be previewed here and are applied only by their dedicated operations.
         */
        post: operations["changes.preview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes/{changeSetId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one change set
         * @description The change set with the documents it wrote (`entities`, cascades included), its reason and its links to an undo or redo. `expand=operations` adds the stored operations, `expand=audit` the audit records of the change set, `expand=labels` the names, the changed paths and, for a project, the lifecycle and archived value before and after, as in `changes.list`. Never part of the presentation audience (403).
         */
        get: operations["changes.get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes/{changeSetId}/redo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Redo an undone change set
         * @description Re-submits the stored operations of an undone change set as a new change set (`redoes` names the original) when the original has an undo and no redo, no other change stands on a field the undo wrote or the redo would write and no project it touches is deleted. A touched document may have changed since in other fields, which stay as they are; a later change of the same field must have come to nothing (for an undone one: redone), so changes of one field are redone oldest first (OWN-D164). Each `expectedVersion` becomes the current version, a project or a person whose add was undone comes out of the trash with the id, key and name it had, other created records get fresh ids, and an operation that names a record an earlier redo made again is repeated on that one; `"@tempId"` references resolve afresh. Otherwise 409 `redo_blocked`. A token must send a `reason` of 5 to 500 characters. The redo is an ordinary change set and can be undone. Send an `Idempotency-Key`.
         */
        post: operations["changes.redo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/changes/{changeSetId}/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo a change set
         * @description Reverses a change set as a new change set (`undoes` names the original) when no later change stands on a field it wrote, no document outside it refers to one the undo would delete, no project it touches is deleted (restore the project first; undoing the delete of a project is the exception), the original is not itself an undo, not already undone and not a migration run. A document it touched may have changed since: a later change of other fields stays as it is, and only the fields this change set wrote get their previous values back, on top of the record as it is now. A later change of the same field must have come to nothing first (undone, or redone and undone again), so changes of one field are undone newest first; any later change of a record stands in the way when the undo would take that record away. It is also refused when the older value would break a rule beside the newer ones (a done milestone would lose its date). A milestone or project whose number only made room for another milestone does not count (OWN-D164). Otherwise 409 `undo_blocked` with `blockers` or a `reason` (`already_undone`, `is_undo`, `migration_channel`). Created children are deleted, a created project or person is soft-deleted, deleted children come back with their ids, a soft-deleted project is restored exactly as it was (its old position in the ranking, then renumbered 1..n), an update gets its previous values back; a milestone comes back at its number and the others make room, so numbers stay 1 to N (OWN-D85). A token must send a `reason` of 5 to 500 characters; a session may leave it out. No preview and no dry run. Send an `Idempotency-Key`.
         */
        post: operations["changes.undo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/dependencies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query dependencies across projects
         * @description The filters of `dependencies.list` plus `projectId`, `targetProjectId` and `eventId`. `?targetProjectId=X` is what waits on project X. A restricted target the caller may not see is shown as `{ restricted: true }` and, on a project dependency, the title as "Restricted project" (API-070).
         */
        get: operations["dependencies.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/dependencies/{dependencyId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one dependency
         * @description The dependency with its version.
         */
        get: operations["dependencies.get"];
        put?: never;
        post?: never;
        /**
         * Delete a dependency
         * @description A hard delete; the audit record keeps the prior document. A token needs a `reason` (query parameter).
         */
        delete: operations["dependencies.delete"];
        options?: never;
        head?: never;
        /**
         * Change a dependency
         * @description Patches the dependency; the rules of `dependencies.create` apply to the result. `projectId` never changes (422 `immutable_field`). Setting `status` to `resolved` sets `resolvedOn` to the given day or today; leaving `resolved` clears it. A token needs a `reason`.
         */
        patch: operations["dependencies.update"];
        trace?: never;
    };
    "/dependencies/{dependencyId}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resolve a dependency
         * @description Sets `status` to `resolved` and `resolvedOn` to the given day or today; a day after today is 422 `value.not_allowed`. Resolving a dependency that is already resolved on that day is a no-op (`changeSetId` null). A token needs a `reason`.
         */
        post: operations["dependencies.resolve"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List events
         * @description Cursor-paginated list of events.
         */
        get: operations["events.list"];
        put?: never;
        /**
         * Add a event
         * @description Creates a event through a change set.
         */
        post: operations["events.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/events/{eventId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one event
         * @description One event with its version as the `ETag`.
         */
        get: operations["events.get"];
        put?: never;
        post?: never;
        /**
         * Delete a event
         * @description A hard delete. A dependency that mirrors the event keeps the event's dates as its `window` (when it had none) and loses `eventId`, in the same change set; the side effects are listed in `meta.sideEffects`.
         */
        delete: operations["events.delete"];
        options?: never;
        head?: never;
        /**
         * Change a event
         * @description Patches the event; the `If-Match` header carries its version.
         */
        patch: operations["events.update"];
        trace?: never;
    };
    "/external-refs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set or remove one external reference
         * @description `set` updates `url` and `note` of the entry with the same `(system, key)` (case-insensitive) or appends one; `remove` deletes it and is idempotent when absent. A request that changes nothing is a no-op: no version bump, `changeSetId` null. `expectedVersion` is the entity's version when given. It warns `external_ref_elsewhere` when the pair is held by another record the caller may see (the warning never names it). The `status` scope suffices for tasks and milestones; a project needs `plan:write` (API-164, recorded; enforced from R4-ACCOUNTS). Never a plan write for a task or milestone (ruling V10), so no `reason` is needed.
         */
        post: operations["externalRefs.apply"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List goals
         * @description Cursor-paginated list of goals.
         */
        get: operations["goals.list"];
        put?: never;
        /**
         * Add a goal
         * @description Creates a goal through a change set.
         */
        post: operations["goals.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals/reorder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set the order of goals
         * @description Rewrites `sortOrder` so the goals follow `goalIds`, which is a permutation of all goals. No If-Match.
         */
        post: operations["goals.reorder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/goals/{goalId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one goal
         * @description One goal with its version as the `ETag`.
         */
        get: operations["goals.get"];
        put?: never;
        post?: never;
        /**
         * Delete a goal
         * @description A hard delete (the audit record keeps the prior document), refused 409 `in_use` while any project, closed or deleted ones included, lists the goal; archive it instead.
         */
        delete: operations["goals.delete"];
        options?: never;
        head?: never;
        /**
         * Change a goal
         * @description Patches the goal; the `If-Match` header carries its version.
         */
        patch: operations["goals.update"];
        trace?: never;
    };
    "/groups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List groups
         * @description Cursor-paginated list of groups.
         */
        get: operations["groups.list"];
        put?: never;
        /**
         * Add a group
         * @description Creates a group through a change set.
         */
        post: operations["groups.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/groups/{groupId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one group
         * @description One group with its version as the `ETag`.
         */
        get: operations["groups.get"];
        put?: never;
        post?: never;
        /**
         * Delete a group
         * @description A hard delete, refused 409 `in_use` while a project has this `groupId`; archive it instead.
         */
        delete: operations["groups.delete"];
        options?: never;
        head?: never;
        /**
         * Change a group
         * @description Patches the group; the `If-Match` header carries its version.
         */
        patch: operations["groups.update"];
        trace?: never;
    };
    "/guide": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the agent guide
         * @description The rules every agent follows when reading or changing the plan (Part 6 section 9). `section` is one heading of the guide; an unknown section is 404. Same text as the MCP tool `get_guide` and the resource `pp://guide`.
         */
        get: operations["guide.get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/healthz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Check that the process is alive
         * @description Answers `{"status":"ok"}` while the process is up. It never touches the database, so it answers with the database stopped. Public and rate-limited per IP; the response is bare JSON, not an envelope.
         */
        get: operations["system.live"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/lookup/external-ref": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Find the records holding an external reference
         * @description `system` is required (case-insensitive); `key` is compared exactly and case-insensitively (no wildcards) and, when omitted, lists every record with a reference of that system. `types` narrows to `project`, `milestone` and `task`. Each match carries the `version`, so the caller can write at once with the right `If-Match`. A deleted record and the records of a deleted project match only with `includeDeleted=true`; a record the caller may not see never matches (API-151). No match is 200 with an empty list.
         */
        get: operations["lookup.externalRef"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/lookup/reference": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the small reference lists
         * @description Goals, groups, calendar windows overlapping `eventsFrom`..`eventsTo` (default today to twelve months on), the size and load bands, the settings and the enum catalogue. `kinds` is a comma list of goals, groups, events, bands, settings, enums (default all); kind `settings` also returns both band lists. Never users or tokens.
         */
        get: operations["lookup.reference"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/milestones": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query milestones across projects
         * @description The filters of `milestones.list` plus `projectId`, `number` (with `projectId`), `externalRef`, `externalSystem` and `hasExternalRef`. `kind` defaults to `milestone`: a deadline is returned only when `kind` asks for it.
         */
        get: operations["milestones.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/milestones/{milestoneId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one milestone
         * @description The milestone or deadline with its version.
         */
        get: operations["milestones.get"];
        put?: never;
        post?: never;
        /**
         * Delete a milestone
         * @description A hard delete; the audit record keeps the prior document. While tasks or dependencies reference the milestone it is refused: 422 `validation`, `errors[0].code = milestone.delete_referenced`, `params` `{taskCount, dependencyCount}`. With `detach=true` the references are set to null in the same change set and listed in `meta.sideEffects`. The milestones after it move up by one so that the numbers stay 1 to N (in `meta.sideEffects`). A token needs a `reason` (query parameter).
         */
        delete: operations["milestones.delete"];
        options?: never;
        head?: never;
        /**
         * Change a milestone
         * @description Patches the milestone. `projectId` and `kind` never change (422 `immutable_field`). `number` reorders (OWN-D85): a whole number from 1 to N, the number of milestones of the project (anything else is 422, "Enter a whole number from 1 to N."). The milestone goes in at that number and the ones between move by one toward the place it left, in the same change set (one undo); each is in `meta.sideEffects` and gets a new version, so an edit based on its old version is 409. The version check of this request is for this milestone only. In `changes.apply` every `number` sent is the one after the whole change set; the same one twice is 422 `milestone.number_duplicate`. No date moves, but planned dates and task end dates are worked out in number order and may. A milestone has no owner, no actual date and no date confirmation (OWN-D37): sending `ownerId`, `actualDate`, `dateConfirmed` or `needsMoreResourcing` is 422. A deadline's `date` changes only here. On a work project a milestone's `date` null makes it calculated: it reads at its planned date, a forecast that moves with the End date (OWN-D95, `plannedDate` of `plan.project` and `plan.sizing`); a date pins it. `status` done with no date sets the date to its planned date, else today, and the date of a done milestone cannot be cleared (422 `milestone.date_required`). With a token, a `reason` is needed unless only `status` and `externalRefs` are sent (API-162, API-163).
         */
        patch: operations["milestones.update"];
        trace?: never;
    };
    "/milestones/{milestoneId}/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set the status of a milestone
         * @description A deadline is `done` when met. Marking a milestone of a work project done sets its `date` to its planned (calculated) date, or today when it has neither (OWN-D80, changed 2026-12-22; listed in `meta.sideEffects`); a date it has is kept, and moving it back to `upcoming` leaves the date. A done milestone still holds the project's End date at its `date`. The status group needs no `reason`: with none, the service writes "Milestone <name> marked done". A request for the status the milestone holds is a no-op (`changeSetId` null). `upsertExternalRefs` updates or appends references in the same write.
         */
        post: operations["milestones.setStatus"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List people
         * @description Sorted by `order` (the order of `settings.peopleOrder`, then name) or `name`. `include=counts` adds `capacityNow` (availability today as a percentage, null when not set) and `openAssignments`. `email` is never returned to a token.
         */
        get: operations["people.list"];
        put?: never;
        /**
         * Add a person
         * @description The person sorts after those listed in `settings.peopleOrder` until `people.reorder`. Names and aliases are unique case-insensitively (409 `duplicate`). `capacity` rows may leave `from`, `percent` and `note` out; a stakeholder has none (`person.stakeholder_capacity`).
         */
        post: operations["people.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/people/reorder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set the order of people
         * @description Writes `settings.peopleOrder`; `personIds` is a permutation of the non-deleted people. No If-Match. In simple access mode the token may call it (REL-AC-18).
         */
        post: operations["people.reorder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/people/{personId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one person
         * @description The person with the whole availability history (`capacity[]`). A deleted person is 404 unless `includeDeleted=true`.
         */
        get: operations["people.get"];
        put?: never;
        post?: never;
        /**
         * Delete a person
         * @description A soft delete: refused (409 `in_use`) while an assignment, a task, milestone or dependency owner or a user links the person; set `active: false` instead. Removes the id from `peopleOrder`. A token needs a `reason` (query parameter).
         */
        delete: operations["people.delete"];
        options?: never;
        head?: never;
        /**
         * Change a person
         * @description Patches the person. `kind` `project-manager` changes no allocation, work or End date: it only takes the person out of the load bands and the over-allocation checks. `kind` `stakeholder` means no capacity: the capacity rows are removed in the same change, their assignments count for nothing (warning `person.stakeholder_assigned` names the projects), and `capacity` rows are refused (`person.stakeholder_capacity`). `capacity` replaces the whole availability history (the server sorts it). `include=loadImpact` adds `meta.loadImpact`: the load cells the change moved (API-183).
         */
        patch: operations["people.update"];
        trace?: never;
    };
    "/people/{personId}/capacity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List a person's availability history
         * @description The rows sorted with the null `from` first. Rows have no ids; a path addresses a row by `from` (`start` stands for null). The `ETag` is the person's version.
         */
        get: operations["people.capacity.list"];
        /**
         * Replace the availability history
         * @description Sugar over `people.update` with `capacity`. Rows `{from?, percent?, note?}`; the server sorts. `from` is unique per person, `percent` is from 0 to 100 with one decimal (0: not available). A stakeholder has no rows (`person.stakeholder_capacity`). `include=loadImpact` adds `meta.loadImpact` (API-183).
         */
        put: operations["people.capacity.replace"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/people/{personId}/capacity/{from}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Set the availability from a date
         * @description Upserts the row whose `from` is the path value (`start` is null): 200 when a row was updated, 201 when one was added. `expectedVersion` is the person's version; absent means the version read in the transaction. Always answers `meta.loadImpact`: the load cells the new availability moved, at most 12 (a longer list is cut and `meta.truncated` names it; API-183, P07-AC-01). Refused for a stakeholder (`person.stakeholder_capacity`).
         */
        put: operations["people.capacity.set"];
        post?: never;
        /**
         * Remove an availability row
         * @description Removes the row whose `from` is the path value; 404 when no row has it.
         */
        delete: operations["people.capacity.delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/people/{personId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Restore a deleted person
         * @description Clears `deletedAt`; no If-Match. The id is not put back in `peopleOrder`. A token needs a `reason`.
         */
        post: operations["people.restore"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/dependency-tracker": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The dependency tracker
         * @description Open and conflicting dependencies grouped by what is needed and by when (BR-DEPTRACK, API-101). Row notes are calculated before filtering; the group counts are recomputed from the kept groups. `type` and `state` (overdue, soon, later, nodate, done) narrow the groups. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.dependencyTracker"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Dated items of the plan
         * @description The `extractEvents` list: deadlines, milestones, calendar windows, asks, starts and ends in the range (a milestone with no entered date at its planned date, `calculated` true; OWN-D80), each with `refType`, `refId` and `refVersion` (API-102). `types` narrows the list. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.events"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Goals with their projects
         * @description Each goal with its in-plan projects in plan order, their schedules, the summed size, the number at risk and the next milestone; projects with no goal are under `noGoal` (API 4.14). Filters: `person`, `group`, `lifecycle`, `q`. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.goals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The plan health report
         * @description The checks of BR-HEALTH in their fixed order, each with its findings; with no `from` and `to` the load check reads every month in which anyone has load (`window` of the answer says which); `check` narrows them and `itemsPerCheck` (1 to 200) cuts each list and adds `findingCount` and `truncated` (API-104). Info findings never make `ok` false. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.health"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/load": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The load model: allocation per person and month
         * @description A cell is what a person's allocations claim in the month, in percent (BR-LOAD): each allocation times the working days it is worked on, divided by the working days of the month on which the person is available (capacity above 0; `availableWeekdays` of a contribution). A day at any other capacity counts whole, so the figure is not weighted by capacity; a month with no available day is 0. `band` and `qBand` name the colour range of a cell, from the five thresholds in `bands` (`none`, `light`, `under`, `full`, `heavy`, `over`, `critical`; BR-LOAD-9); over-allocated is `over` and `qOver` (above 110.05), not the band. With a filter that leaves projects out (`goal`, `group`, `lifecycle`, `q`) the figures count the kept projects only, while the bands, `over`, `qOver`, `overMonths` and `overAllocated` stay those of the person's whole load, which `allocatedAll` then gives per month. A person of kind `project-manager` is not measured: every `band` and `qBand` is `light` and no `over` is true, while the figures, the work and `team` count as for everyone. A stakeholder has no capacity: no row, no work and no part of `team`. `person` restricts rows only; `team` still sums every row of the kept projects (API-099). `detail=matrix` omits the contributions and the cell strings; `kinds` filters person rows by kind. Restricted work is summed into one contribution per cell, labelled "Restricted project" ("Other work" under the presentation audience). Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.load"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/people/{personId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The person page: availability, assignments and load
         * @description `include` (any of capacity, assignments, load; default all) and `from`, `to` (default the plan window, as in `plan.load`) shape the page. Assignments, milestones and dependencies of hidden projects are omitted; their allocation still counts in `load`. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.person"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The projects table in plan order
         * @description One row per in-plan project in BR-ORDER with group heading flags, the entered size and dates, the calculated `schedule` (API-186), people, counts and the next milestone (API-180). Closed projects are in `projects.list`. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.projects"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/projects/{projectRef}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The computed view of one project
         * @description The project with its schedule, people (availability and load period), milestones with their tasks and `taskEnd` (the working day the tasks that lead to the milestone finish at the project's rate, milestone by milestone in number order, done tasks left out; null when it cannot be placed; OWN-D62) and `plannedDate` (the forecast a milestone with `date` null is read at: `taskEnd`, and a date too when its tasks are all done or it has none, as in `plan.sizing`; OWN-D95), deadlines, tasks, dependencies, dated items and schedule notes. A readable project that is not in the plan is answered, never 404 (API 4.14). Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.project"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/projects/{projectRef}/finish-by": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * What it would take for one project to finish by a date
         * @description BR-DEADLINEFIT as OWN-D145 rewrote it. `date` is required: no deadline of the project is read. Three answers, each enough on its own: `morePeople` (full-time people, allocation x capacity, on average over the days up to the date; the same as total allocation; `withinLimit`: the people now on the project can give it without anyone going above 110% in a month; `overNow`: those of them who are above 110% already, who can give no more; `peopleFirstDay`: the people on the first day counted, the figure of the project page, where `peopleNow` is the average up to the date), `lessScope` (the days of work left that fit, what goes, and the Scope that leaves) and `earlierStart` (the latest start date, with the open dated milestones and the waits moved along as `projects.update` moves them). An answer that is not possible has `possible` false and a `reason`: `held` (`heldBy` lists the dated milestones and waits that end after the date), `no_work_left`, `no_days`, `no_capacity`, `counts_from_today` (the start has come) or `before_today`. When the project already finishes by the date `already` is true and the answers are null. `finish` is null beyond the planning horizon. It writes nothing and chooses nobody and no task. An event, a closed project and one with no schedule are 422 `project.finish_by_unavailable`; unknown, deleted or hidden projects are 404. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.finishBy"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/quarters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Projects by fiscal quarter
         * @description Per fiscal quarter of the range, the projects active in it in BR-ORDER with their status in the quarter, team, size text and the milestone, deadline and ask items (BR-FISCAL, API-100). A project with no start date is in no quarter: it is listed once in `noStart`, whatever the range, with what its schedule misses and no dates. Restricted projects are omitted. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.quarters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/roadmap": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The roadmap: everything the Gantt needs
         * @description Rows in BR-ORDER then BR-FOLLOWS with group heading rows, each project with its schedule, geometry in percent of the window, milestones, deadlines, open dependencies and schedule notes (API-098). A milestone with `date` null is placed at its `plannedDate` (OWN-D80). `include` (comma list of milestones, keyDates, deadlines, events, notes, dependencies, people), `detailProjects` and `projectId` (at most 20 project references each) narrow the response; filters are applied to the output and never change what the engine calculates (API-096). Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.roadmap"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/schedule-notes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Schedule notes
         * @description The schedule notes of BR-SCHEDNOTES in the engine's order, each with a stable `key`, its entity (milestone, project or person) with id and version, and the counts by code (API-103). `person.over_allocated` covers every month in which anyone has load. `limit` (1 to 500, default 200) and `cursor` page the notes; the counts cover every note of the filter. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.scheduleNotes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/sizing/{projectRef}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The size and finish breakdown of one project
         * @description BR-SIZE: where a project's size, rate and End date come from. Read-only: it writes nothing. A project that cannot be scheduled is not an error: the breakdown is returned with `missing` filled and `schedule.state = 'unscheduled'`; a deferred or cancelled project returns `schedule: null` (API-174). `milestones` lists the project's milestones in number order with `taskEnd`: the working day the tasks that lead to each finish at the project's rate, milestone by milestone, done tasks left out (null when it cannot be placed or has no open task; OWN-D62), and `plannedDate`, the forecast a milestone with `date` null is read at: `taskEnd`; when its tasks are all done, the latest `actualFinish` entered on them, else the first working day from today or the start; with no task, the date of the milestone before it. It moves with the End date (OWN-D95). Unknown, deleted or hidden projects are 404. Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.sizing"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plan/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The plan summary (counts, order, gaps, load, tracker, health)
         * @description The "sync plan" report: counts, the plan order with each project's schedule, gaps, load, the dependency tracker, schedule notes, health and standing warnings. Who is over-allocated (`overAllocated`, `load.overAllocatedPeople`) is of every month in which anyone has load, as in the notes and the health check, unless `from` or `to` is given; `load.months`, `team` and `peakTeamWork` are of the window. Counts, order, gaps, notes and health omit restricted projects; load still counts their work (API-097). Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).
         */
        get: operations["plan.summary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List projects
         * @description Sorted by `startDate,key` by default (OWN-D24: the entered start date, no start date last, then the key; a list shows no group headings), or by `planOrder` (the grouped plan order of BR-ORDER: groups by earliest start date, No group last, a group's members by start date, no start date last, then the key; OWN-D93: `rank` orders nothing here), `rank` (a plain field), `key`, `title`, `startDate` or `updatedAt`. With neither `inPlan` nor `lifecycle` the list holds the proposed, active and paused projects; closed ones need `inPlan=false` or an explicit `lifecycle`. `inPlan=true` means a plan lifecycle (proposed, active or paused) and not deleted; a rank is not required (OWN-D22). `q` searches title, key, summary and tags. `expand` accepts `milestones`, `tasks`, `assignments`, `dependencies`, `waits`, `attachments`, `goals`, `group`, `people` and `counts` (children in their default order; `people` adds `meta.people`; `calc` adds `calc.schedule`, the calculated `ProjectSchedule` or null, with `meta.today` and `meta.asOf`; `asOf` applies with `calc`). Under `audience=presentation`, and always for a viewer, internal fields are removed. An archived project (OWN-D148) is left out; `archived=include` adds the archived ones and `archived=only` holds nothing else (Settings, Projects is the one screen that asks).
         */
        get: operations["projects.list"];
        put?: never;
        /**
         * Create a project
         * @description `key` and `title` are required; `type` defaults to `work`, `lifecycle` to `proposed`, `health` to `on-track`. An optional `rank` (a whole number from 1) is the position of the project inside its group; it is not unique and nothing else shifts. `visibility` and `restrictedTo` are refused from a token (403 `session_required`). A key held by a hidden or deleted project answers a generic 409 `duplicate`.
         */
        post: operations["projects.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one project
         * @description By id, key or a retired key. A retired key (`previousKeys`) answers 308 with the canonical path in `Location`; clients follow it. `expand` accepts `milestones`, `tasks`, `assignments`, `dependencies`, `waits`, `attachments`, `goals`, `group`, `people` and `counts`: children embed in their default order (milestones by date then number, waits by start date, the others by `sortOrder`; each wait carries its calculated `firstDay` and `endDate`), `counts` adds the counts of milestones (kind milestone), tasks, assignments, waits and open dependencies, `people` adds `meta.people`; `taskStatus` (comma list) filters the expanded tasks. A deleted project is 404 unless `includeDeleted=true`. An archived project (OWN-D148) is 404, as a project that does not exist, unless `archived=include`.
         */
        get: operations["projects.get"];
        put?: never;
        post?: never;
        /**
         * Delete a project
         * @description A soft delete (`deletedAt`): the rank is kept as it is and the children become read-only. A token needs a `reason` (query parameter), also in simple access mode (owner ruling Z13). Restore with `projects.restore`.
         */
        delete: operations["projects.delete"];
        options?: never;
        head?: never;
        /**
         * Change a project
         * @description Patches the project; the server-set keys are refused (422 `unrecognized_keys`). `key` renames it (the old key redirects). `lifecycle` follows the table of the lifecycle actions; a close needs `closure.date`. On a closed project `closure.date` and `closure.outcome` may be edited. Writing `remainingDays` sets `remainingAsOf` to today. Moving the `startDate` of a work project from one day to another moves its milestones that are not done and its waits by the same number of working days, in the same change set (listed in `meta.sideEffects`; deadlines, done milestones and items the same change set names stay; OWN-D62); moving an event moves its finish and its milestones that are not done by the same working days (weekends and holidays skipped, as the items of a work project move; OWN-D150). `carry: false` saves the new `startDate` alone and moves none of these (default true; it is a choice of the write and is not stored; OWN-D76). `visibility` and `restrictedTo` are refused from a token. `archived` (OWN-D148) is sent alone, with no other field (422 `project.archive_alone`): `true` archives the project, `false` brings it back, exactly as `projects.archive` and `projects.unarchive` do, and only the owner may send it (403). Every other change of an archived project is refused: 422 `project.archived`.
         */
        patch: operations["projects.update"];
        trace?: never;
    };
    "/projects/{projectRef}/activate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Activate a project
         * @description `proposed` to `active`.
         */
        post: operations["projects.activate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Archive a project
         * @description OWN-D148: sets `archived` to true, whatever the lifecycle. The project leaves the plan and every read but `projects.list` with `archived=include|only` and `projects.get` with `archived=include`: it is not scheduled, its work counts in nobody's load, and a dependency of another project that waits on it stays open and names a project the plan no longer has (warning `project.has_dependents`). Nothing is deleted and nothing else in the project changes. While it is archived, every write to it and to what it holds is refused (422 `project.archived`), except `projects.unarchive` and `projects.delete`. One audited change set, undoable. The owner only (403 otherwise). A token needs a `reason`.
         */
        post: operations["projects.archive"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/assignments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the assignments of a project
         * @description In the project's own order (`sortOrder`). Filters `personId` and `hasAllocation=true|false` (an assignment with or without an allocation percentage).
         */
        get: operations["assignments.list"];
        /**
         * Create or update the assignment of a person
         * @description Matches the existing assignment of that person on the project: updates it (`expectedVersion` checked when given), else creates one. The update is a patch (API-029, ruling Q20): a member absent from the body keeps its stored value, so an omitted `allocationPercent` keeps the stored allocation and an explicit `allocationPercent: null` clears it; on create an absent `allocationPercent` is null. 200 when updated, 201 when created. Without `expectedVersion` the version read inside the transaction is used. A person with two assignments on the project (possible in a plan from before OWN-D128) is refused (`assignment.person_duplicate`): change one by its id.
         */
        put: operations["assignments.upsert"];
        /**
         * Assign a person to a project
         * @description `personId` is required and must be a known person (`assignment.person_unknown`). `allocationPercent` is a number from 0 to 100 with at most 1 decimal (`assignment.allocation_invalid` otherwise; 0 is legal; a range such as `10-20` is not a number); null or absent is "No allocation set" and adds nothing to the rate. An assignment has no dates: the person counts for the whole project. A person has one assignment on a project (`assignment.person_duplicate`). A stakeholder may be assigned, with or without an allocation: the assignment is stored, counts for nothing (a stakeholder has no capacity) and raises no warning.
         */
        post: operations["assignments.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/attachments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the attachments of a project
         * @description In creation order; filter `kind`. `note` is omitted under presentation.
         */
        get: operations["attachments.list"];
        put?: never;
        /**
         * Attach a link to a project
         * @description Links only: `http` and `https` (a `wiki` attachment holds a path ending in `.md`). The URL is stored and never fetched.
         */
        post: operations["attachments.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a project
         * @description From `proposed`, `active`, `paused` or `deferred` to `cancelled`. `date` defaults to today.
         */
        post: operations["projects.cancel"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Complete a project
         * @description `active` or `paused` to `complete`. `date` defaults to today. The project leaves the plan; its rank stays as it is.
         */
        post: operations["projects.complete"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/defer": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Defer a project
         * @description From `proposed`, `active` or `paused` to `deferred`. `date` defaults to today.
         */
        post: operations["projects.defer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/dependencies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the dependencies of a project
         * @description In the project's own order (`sortOrder`, default) or by `needBy` (undated last). Filters `type`, `status`, `milestoneId`, `ownerId` and `needBy` (with `.lte` and `.gte`).
         */
        get: operations["dependencies.list"];
        put?: never;
        /**
         * Add a dependency
         * @description `type` and `title` are required (`dependency.title_required`). A `project` dependency names a `target` `{ projectId, milestoneId? }` (`dependency.target_not_found`, `dependency.target_self`, `dependency.target_type_mismatch` for a target on another type, `dependency.milestone_not_in_project`); a restricted target is accepted and warns `dependency.target_restricted`. `window` is `{ start, finish }` with start not after finish (`dependency.window_invalid`); dates are plan dates (`dependency.date_invalid`). An `eventId` is for an event dependency only; an owner is `ownerId` or `ownerText`, not both; `resolvedOn` needs the status `resolved` and is not after today (`value.not_allowed`). Warnings: `dependency.target_unresolved`, `dependency.target_not_in_plan`, `dependency.cycle`, `dependency.resolved_without_date`.
         */
        post: operations["dependencies.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/milestones": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the milestones of a project
         * @description Milestones and deadlines of one project, by `date` (undated last) then `number`; or by `number` or `name`. `number` is the milestone's place in the project's order (OWN-D85: 1 to N, whatever the dates), so the default order by date may read 2, 1, 3; sort by `number` for the order. Filters `kind`, `status`, `deadlineType`, `date` (with `.gte` and `.lte`); `q` searches the name and the completion criterion.
         */
        get: operations["milestones.list"];
        put?: never;
        /**
         * Add a milestone or deadline
         * @description `name` is required; `kind` defaults to `milestone`. A milestone goes to the end of the project's order, or in at `number` when it is sent (a whole number from 1 to the number of milestones plus 1, else 422): the ones from there on move by one, are written in the same change set and are listed in `meta.sideEffects` (OWN-D85). The project version rises. It needs a `date` on an event project; an undated milestone on a work project is valid: it is calculated from its tasks (OWN-D80). A deadline takes no number; a deadline needs a `date` and may carry a `deadlineType`.
         */
        post: operations["milestones.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Pause a project
         * @description `active` to `paused`; an optional `healthNote` is stored.
         */
        post: operations["projects.pause"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/rename-key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Rename a project key
         * @description The old key goes to `previousKeys` and redirects (308) permanently. A key held by another project is 409 `duplicate`.
         */
        post: operations["projects.renameKey"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/reopen": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Reopen a closed project
         * @description From `complete`, `deferred` or `cancelled`; `closure` becomes null. `lifecycle` defaults to `active`. A `rank` that is given replaces the stored one; absent keeps it.
         */
        post: operations["projects.reopen"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Restore a deleted project
         * @description Clears `deletedAt`; no If-Match. The stored `rank` is kept; a `rank` in the body replaces it. A token needs a `reason`.
         */
        post: operations["projects.restore"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resume a project
         * @description `paused` to `active`.
         */
        post: operations["projects.resume"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the tasks of a project
         * @description In the project's own order (`sortOrder`, default) or by `name`. Filters `status` and `milestoneId` (`none` is the tasks that lead to no milestone); `q` searches the name and the description. A task has no owner and no dates, so there is no such filter.
         */
        get: operations["tasks.list"];
        put?: never;
        /**
         * Add a task
         * @description `name` is required. `effortDays` is days of work (one person, one full day at 100 %), 0 to 1000 with at most 3 decimals; empty or null is stored as null (the task counts 0 days and warns `task.unsized`). `milestoneId` must be a milestone of this project (not a deadline). `sortOrder` defaults to the end. A task on an event project is 422 `task.on_event_project`. A task has no owner, no dates and no `datesPinned`.
         */
        post: operations["tasks.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/tasks/reorder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Reorder the tasks of a project
         * @description `taskIds` is a permutation of the project's tasks. It rewrites `sortOrder` as 1 to n in one change set; only the tasks whose position changes get a new version. Without a version check: the order is read inside the transaction.
         */
        post: operations["tasks.reorder"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/unarchive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Unarchive a project
         * @description OWN-D148: sets `archived` to false. The project is back in the plan and in every read as it was, with everything it holds. Refused with 422 `project.plan_name_duplicate` when another plan project took its plan name meanwhile. One audited change set, undoable. The owner only (403 otherwise). A token needs a `reason`.
         */
        post: operations["projects.unarchive"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/projects/{projectRef}/waits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the waits of a project
         * @description A wait is a pause in a work project: its allocated people do no work on its days. It covers `days` consecutive working days (Monday to Friday, less the US holidays the plan leaves out) from `startDate`, or from the next working day when `startDate` is a weekend day or a holiday. `firstDay` and `endDate` are calculated and returned, never entered. A wait moves the project's End date out by the working days it removes from the work, and holds the End date until its own end when that is later than the work and the last dated milestone; milestones and deadlines never move. In start-date order (default) or by `name`. Filter `startDate` (with `.lte` and `.gte`); `q` searches the name and the description.
         */
        get: operations["waits.list"];
        put?: never;
        /**
         * Add a wait to a project
         * @description A wait is a pause in a work project: its allocated people do no work on its days. It covers `days` consecutive working days (Monday to Friday, less the US holidays the plan leaves out) from `startDate`, or from the next working day when `startDate` is a weekend day or a holiday. `firstDay` and `endDate` are calculated and returned, never entered. A wait moves the project's End date out by the working days it removes from the work, and holds the End date until its own end when that is later than the work and the last dated milestone; milestones and deadlines never move. `name` (what is being waited for), `startDate` and `days` are required; `days` is a whole number from 1 to 1305 (`wait.days_invalid`, a fraction is refused). A wait on an event project is 422 `wait.on_event_project`. The response lists nothing about the End date; run it as a dry run through `changes.preview` to read `finishChanges`.
         */
        post: operations["waits.create"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Check that the service can serve requests
         * @description Answers `{"status":"ok"}` when the database answers on a primary, `settings.schemaVersion` equals the version the code expects and no migration is pending; otherwise 503 `{"status":"fail"}`. No detail is given. Public; the response is bare JSON.
         */
        get: operations["system.ready"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Search the plan
         * @description One search over projects (title, plan title, key, Epic, summary, tags, Plan brief), milestones and deadlines (name), tasks (name, Jira keys), waits (name), dependencies (title, who it waits on) and people (name, full name, aliases, title, company). `q` is 2 to 200 characters after trimming; it is cut into terms at white space (the first 8 are used, `terms` says which) and a record matches when every term starts a word in one of its fields, whatever the case and the accents. The text is compared as it is: no wildcard, no operator, no expression. `kinds` narrows to a comma list of project, milestone, task, wait, dependency, person. `limit` (1 to 100, default 10) is the most hits returned of each kind; `counts` holds how many matched. Order: by kind; inside a kind a record whose key, Epic or Jira key is the query (`exact`), then the ones with every term in the name, then the rest, each by name. Closed projects are included (`project.closed`); a project in Trash, what is in it and a deleted person are not. A restricted project and what is in it are left out for a caller who may not see it, and under `audience=presentation`, as in the plan reads; internal fields (a health note, a closure outcome) are never searched. Nothing is written, and the query is not stored.
         */
        get: operations["search.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read the settings
         * @description The singleton settings document with its version (the `ETag`, the `If-Match` of `settings.update`).
         */
        get: operations["settings.get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Change settings
         * @description Patches any settings field except `schemaVersion`; every update is a change set. A token needs a `reason` of 5 to 500 characters (owner ruling Z13). A token must also send the `previewHash` of a `changes.preview` of the same update (the same one-operation change set, with the `expectedVersion` of the `If-Match` and the same `reason`): without it 428 `precondition_required`, with a stale one 409 `preview_changed` (owner rulings Z13, Z15).
         */
        patch: operations["settings.update"];
        trace?: never;
    };
    "/system/backup-status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the state of the nightly backup
         * @description What the backup job of this server wrote about its last run. `state` is `success`, `failed`, `running`, `interrupted` (a run that began more than 3 hours ago and never ended), `unknown` (the status cannot be read) or `not_configured` (there is none; `configured` is then false). `lastSuccessAt`, `backupName` and `ageHours` (whole hours, rounded down) describe the last good backup, also when a later run failed; they are null when there is none. `fresh` is true while that backup is at most `maxAgeHours` old. `macCopy` (OWN-D149) is what the owner's Mac last reported about its own copy of the backups, a statement by the Mac and not a proof: `state` is `ok` (every set it holds matched its manifest), `quarantined` (a copy failed its check there), `pull_failed` (its last pull did not complete), `stale` (no report for more than 3 days), `never` (no report yet, or no backups on this server) or `unreadable` (the report is not one this server accepts); `checkedAt` is the time of the report and `silentDays` the whole days since; `newestSet` and `sets` are the newest set on the Mac and how many it holds, and `holdsNewest` says whether that set is this server's newest good backup; these three are null for `stale`, `never` and `unreadable`. No path, hash, size, host name or error text is returned. Owner only, from a browser session: the API token is 403 `session_required`. No MCP tool.
         */
        get: operations["system.backupStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/system/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the state of this server
         * @description The state of this server, read on it at the moment of the call; nothing is fetched from anywhere else. `app`: the application version, the commit it was built from (`dev` on a development checkout), the API version, the environment, the schema version of the database beside the one this code expects, the migrations not yet applied (must be none) and the last one applied, when the process started and for how long it has run, and the log level. `runtime`: the Node.js and MongoDB versions and the free space of the volume the application runs from. `database`: whether it answers, its size (data and indexes) and the estimated number of documents in each collection. `events.last24h`: how many sign-ins failed and were blocked, tokens were refused, requests were refused for a rate limit or as forbidden, and unexpected errors happened, counted in memory since `since` (the start of the process, or 24 hours ago). `auth.sessions`: browser sessions that have not expired; a session ended by a change of the password is counted until its row expires. `rateLimits`: the limits in force per minute for a browser session and for the API token, the limit per address, and the token's requests in flight now. `backup`: the one line of `system.backupStatus` (the last good backup, and the state the owner's Mac last reported for its copy). `switches`: the MCP switches, whether an API token is set, and every limit that is not at its default. `notices`: what the owner should look at, in words; empty when there is nothing. No password, token, key, connection string, host name, address or path is returned. Owner only, from a browser session: the API token is 403 `session_required`. No MCP tool.
         */
        get: operations["system.status"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query tasks across projects
         * @description The filters of `tasks.list` plus `projectId`, `milestoneNumber` (with `projectId`), `externalRef`, `externalSystem` and `hasExternalRef`. `?projectId=...&status=not-started,under-way` is a project's open work.
         */
        get: operations["tasks.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/tasks/{taskId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one task
         * @description The task with its version.
         */
        get: operations["tasks.get"];
        put?: never;
        post?: never;
        /**
         * Delete a task
         * @description A hard delete; the audit record keeps the prior document. Nothing references a task. A token needs a `reason` (query parameter).
         */
        delete: operations["tasks.delete"];
        options?: never;
        head?: never;
        /**
         * Change a task
         * @description Patches the task. `projectId` never changes. `actualFinish` is written only when sent and needs status `done`: moving to `done` without it records no date, but for the last open task of a project in the plan, which gets today; leaving `done` clears it. With a token, a `reason` is needed unless only `status`, `actualFinish` and `externalRefs` are sent: `effortDays` without one is 422 `reason_required` and writes nothing (API-162, API-163).
         */
        patch: operations["tasks.update"];
        trace?: never;
    };
    "/tasks/{taskId}/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set the status of a task
         * @description Moving to `done` records `actualFinish` when it is sent and no date when it is not, but for the last open task of a project in the plan, which gets today; moving to any other status clears it. A date after today is 422 `task.actual_finish_future`. The status group needs no `reason`: with none, the service writes "Task <name> marked done". A request for the status the task holds is a no-op (`changeSetId` null). `upsertExternalRefs` updates or appends references in the same write.
         */
        post: operations["tasks.setStatus"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/trash/{recordId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read what a permanent delete would take
         * @description The dry run of `trash.delete`: a project or person in the trash with its version (the `ETag`), what it holds (`holds`; `people` counts the allocations) and what goes or changes outside it (`elsewhere`): the dependencies of other projects that wait on it, with the names of at most 10 of those projects, the calendar windows for this project alone, which are deleted, and those for other projects too, which only lose it from their list. Writes nothing. The owner in a browser session only. 422 `trash.not_in_trash` for a record that is not deleted.
         */
        get: operations["trash.get"];
        put?: never;
        post?: never;
        /**
         * Delete a record in the trash permanently
         * @description Removes one deleted project or person for good; it cannot be undone or restored. A project goes with everything it holds, with the dependencies of other projects that wait on it and with the calendar windows for it alone, in one change set; its key and title are free again. The audit trail and the change sets stay as they are and get a record of this delete (who, when, the name and key, and what went with it); an undo or redo of an older change of the record is 409 with a blocker `project_purged`, `person_purged` or `record_purged`. A person who is still referenced is 409 `in_use`. The owner in a browser session only: a token gets 403 and there is no MCP tool. A record that is not in the trash is 422 `trash.not_in_trash`: delete it first with `projects.delete` or `people.delete`.
         */
        delete: operations["trash.delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/users/me/preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read your display preferences
         * @description Returns the caller's free-form preferences object (`me` is a literal, never a user id).
         */
        get: operations["users.preferences.get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Merge into your display preferences
         * @description A top-level key of `preferences` replaces the stored key; `null` removes it. At most 16 KiB after the merge, keys of at most 64 characters with no `$` prefix and no dot, at most one write per second. No version, no audit record, no feed record. Session only.
         */
        patch: operations["users.preferences.update"];
        trace?: never;
    };
    "/version": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the application and API version
         * @description Returns the installation name (`settings.installationName`, null when unset) and the application version, the API version (`1.<minor>`), the build identifier and the server time. Nothing else is disclosed. Requires a principal.
         */
        get: operations["system.version"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/waits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Query waits across projects
         * @description The filters of `waits.list` plus `projectId`. `?startDate.gte=2027-03-01&startDate.lte=2027-03-31` is the waits that start in March; the calculated `endDate` is not a filter, so read it from each row.
         */
        get: operations["waits.query"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/waits/{waitId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Read one wait
         * @description The wait with its version, its calculated `firstDay` and `endDate`.
         */
        get: operations["waits.get"];
        put?: never;
        post?: never;
        /**
         * Delete a wait
         * @description A hard delete; the audit record keeps the prior document, so undo brings it back. Nothing references a wait. A token needs a `reason` (query parameter).
         */
        delete: operations["waits.delete"];
        options?: never;
        head?: never;
        /**
         * Change a wait
         * @description Patches the wait; the rules of `waits.create` apply to the result. `projectId` never changes (422 `immutable_field`). Changing `startDate` or `days` moves the calculated end date and so can move the project's End date. A token needs a `reason`.
         */
        patch: operations["waits.update"];
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        AssignmentsCreateData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        AssignmentsCreateRequest: {
            allocationPercent?: number | null;
            personId: string;
            reason?: string;
            role?: string | null;
            sortOrder?: number;
        };
        AssignmentsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        AssignmentsGetData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        AssignmentsListData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        AssignmentsQueryData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        AssignmentsUpdateData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        AssignmentsUpdateRequest: {
            allocationPercent?: number | null;
            personId?: string;
            projectId?: string;
            reason?: string;
            role?: string | null;
            sortOrder?: number;
        };
        AssignmentsUpsertData: {
            allocationPercent: number | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            personId: string;
            projectId: string;
            role: string | null;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        AssignmentsUpsertRequest: {
            allocationPercent?: number | null;
            expectedVersion?: number;
            personId: string;
            reason?: string;
            role?: string | null;
        };
        AttachmentsCreateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            /** @enum {string} */
            kind: "link" | "jira" | "sharepoint" | "wiki";
            note: string | null;
            projectId: string;
            title: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            url: string;
            version: number;
        };
        AttachmentsCreateRequest: {
            /** @enum {string} */
            kind: "link" | "jira" | "sharepoint" | "wiki";
            note?: string | null;
            reason?: string;
            title: string;
            url: string;
        };
        AttachmentsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        AttachmentsGetData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            /** @enum {string} */
            kind: "link" | "jira" | "sharepoint" | "wiki";
            note: string | null;
            projectId: string;
            title: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            url: string;
            version: number;
        };
        AttachmentsListData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            /** @enum {string} */
            kind: "link" | "jira" | "sharepoint" | "wiki";
            note: string | null;
            projectId: string;
            title: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            url: string;
            version: number;
        }[];
        AttachmentsUpdateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            /** @enum {string} */
            kind: "link" | "jira" | "sharepoint" | "wiki";
            note: string | null;
            projectId: string;
            title: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            url: string;
            version: number;
        };
        AttachmentsUpdateRequest: {
            /** @enum {string} */
            kind?: "link" | "jira" | "sharepoint" | "wiki";
            note?: string | null;
            reason?: string;
            title?: string;
            url?: string;
        };
        AuditGetData: {
            /** @enum {string} */
            action: "create" | "update" | "delete" | "restore";
            actor: {
                name: string;
                tokenId: string | null;
                userId: string;
            };
            at: string;
            cascade: boolean;
            changeSetId: string | null;
            /** @enum {string} */
            channel: "ui" | "api" | "mcp" | "migration" | "system";
            detail: {
                [key: string]: unknown;
            } | null;
            diff: {
                after: unknown;
                before: unknown;
                path: string;
            }[];
            entityId: string;
            entityType: string;
            id: string;
            projectId: string | null;
            proposalId: string | null;
            reason: string | null;
            requestId: string;
            tool: string | null;
            versionAfter: number | null;
        };
        AuditQueryData: {
            /** @enum {string} */
            action: "create" | "update" | "delete" | "restore";
            actor: {
                name: string;
                tokenId: string | null;
                userId: string;
            };
            at: string;
            cascade: boolean;
            changeSetId: string | null;
            /** @enum {string} */
            channel: "ui" | "api" | "mcp" | "migration" | "system";
            detail: {
                [key: string]: unknown;
            } | null;
            diff: {
                after: unknown;
                before: unknown;
                path: string;
            }[];
            entityId: string;
            entityType: string;
            id: string;
            projectId: string | null;
            proposalId: string | null;
            reason: string | null;
            requestId: string;
            tool: string | null;
            versionAfter: number | null;
        }[];
        AuthLoginRequest: {
            password: string;
        };
        AuthLogoutRequest: Record<string, never>;
        AuthSessionData: {
            authenticated: boolean;
            csrf?: string;
            user?: {
                /** @constant */
                id: "usr_owner";
                name: string;
                /** @constant */
                role: "owner";
            };
        };
        ChangesApplyData: {
            at: string | null;
            changeSetId: string | null;
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                entityId: string;
                entityType: string;
                projectId: string | null;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            idMap: {
                [key: string]: string;
            };
            results: {
                entity: string;
                id: string;
                index: number;
                /** @enum {string} */
                op: "create" | "update" | "delete";
                tempId?: string;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            seq: number | null;
            sideEffects: {
                after: unknown;
                before: unknown;
                entity: string;
                field: string;
                id: string;
            }[];
            undoable: boolean;
        };
        ChangesApplyRequest: {
            operations: ({
                data: {
                    [key: string]: unknown;
                };
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                /** @constant */
                op: "create";
                tempId?: string;
            } | {
                data: {
                    [key: string]: unknown;
                };
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                expectedVersion?: number;
                id: string;
                /** @constant */
                op: "update";
            } | {
                detach?: boolean;
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                expectedVersion?: number;
                id: string;
                /** @constant */
                op: "delete";
            })[];
            previewHash?: string;
            reason?: string;
        };
        ChangesFeedData: {
            actor: {
                name: string;
                tokenId?: string;
                userId: string;
            };
            at: string;
            changeSetId: string;
            /** @enum {string} */
            channel: "ui" | "api" | "mcp" | "migration" | "system";
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                changedPaths: string[];
                diff?: {
                    after: unknown;
                    before: unknown;
                    path: string;
                }[];
                entityId: string;
                entityType: string;
                externalRefs: {
                    key: string;
                    note: string | null;
                    system: string;
                    url: string | null;
                }[];
                label: string;
                projectId?: string;
                projectKey?: string;
                version: number | null;
            }[];
            proposalId?: string;
            reason?: string;
            redoes?: string;
            undoes?: string;
        }[];
        ChangesGetData: {
            actor: {
                name: string;
                tokenId: string | null;
                userId: string;
            };
            at: string;
            audit?: {
                [key: string]: unknown;
            }[];
            /** @enum {string} */
            channel: "ui" | "api" | "mcp" | "migration" | "system";
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                archived?: {
                    after: boolean;
                    before: boolean;
                };
                changedPaths?: string[];
                entityId: string;
                entityType: string;
                label?: string | null;
                labelBefore?: string | null;
                lifecycle?: {
                    /** @enum {string} */
                    after: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
                    /** @enum {string} */
                    before: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
                };
                projectId: string | null;
                projectKey?: string | null;
                projectTitle?: string | null;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            id: string;
            idMap: {
                [key: string]: string;
            };
            operations?: {
                [key: string]: unknown;
            }[];
            proposalId: string | null;
            reason: string | null;
            redoes: string | null;
            redoneBy: string | null;
            requestId: string;
            summary: string;
            undoes: string | null;
            undoneBy: string | null;
        };
        ChangesListData: {
            actor: {
                name: string;
                tokenId: string | null;
                userId: string;
            };
            at: string;
            audit?: {
                [key: string]: unknown;
            }[];
            /** @enum {string} */
            channel: "ui" | "api" | "mcp" | "migration" | "system";
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                archived?: {
                    after: boolean;
                    before: boolean;
                };
                changedPaths?: string[];
                entityId: string;
                entityType: string;
                label?: string | null;
                labelBefore?: string | null;
                lifecycle?: {
                    /** @enum {string} */
                    after: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
                    /** @enum {string} */
                    before: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
                };
                projectId: string | null;
                projectKey?: string | null;
                projectTitle?: string | null;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            id: string;
            idMap: {
                [key: string]: string;
            };
            operations?: {
                [key: string]: unknown;
            }[];
            proposalId: string | null;
            reason: string | null;
            redoes: string | null;
            redoneBy: string | null;
            requestId: string;
            summary: string;
            undoes: string | null;
            undoneBy: string | null;
        }[];
        ChangesPreviewData: {
            errors: ({
                code: string;
                message: string;
                path: string;
                source: string;
            } & {
                [key: string]: unknown;
            })[];
            idMap: {
                [key: string]: string;
            };
            impact: {
                dependencyTracker: {
                    after: {
                        done: number;
                        later: number;
                        noOwner: number;
                        nodate: number;
                        open: number;
                        overdue: number;
                        rows: number;
                        soon: number;
                    };
                    before: {
                        done: number;
                        later: number;
                        noOwner: number;
                        nodate: number;
                        open: number;
                        overdue: number;
                        rows: number;
                        soon: number;
                    };
                };
                finishChanges: {
                    after: string | null;
                    before: string | null;
                    hadSchedule: boolean;
                    hasSchedule: boolean;
                    projectId: string;
                    projectKey: string;
                }[];
                health: {
                    after: {
                        [key: string]: number;
                    };
                    before: {
                        [key: string]: number;
                    };
                    changed: string[];
                };
                load: {
                    changedCells: {
                        after: number;
                        availableDaysAfter: number;
                        /** @enum {string} */
                        bandAfter: "none" | "light" | "under" | "full" | "heavy" | "over" | "critical";
                        /** @enum {string} */
                        bandBefore: "none" | "light" | "under" | "full" | "heavy" | "over" | "critical";
                        before: number;
                        delta: number;
                        name: string;
                        overAfter: boolean;
                        overBefore: boolean;
                        personId: string;
                        rowKey: string;
                        ym: string;
                    }[];
                    months: string[];
                    overAllocatedAfter: string[];
                    overAllocatedBefore: string[];
                };
                loadAfter?: {
                    cells: {
                        allocated: number;
                        assigned: boolean;
                        availableDays: number;
                        availableWeekdays: number;
                        gone: (string | null)[];
                        lines: {
                            activeDays: number | null;
                            allocated: number;
                            allocationPercent: number | null;
                            assignmentId: string | null;
                            noSchedule: boolean;
                            projectId: string | null;
                            workDays: number;
                        }[];
                        over: boolean;
                        pauses: {
                            assignmentId: string | null;
                            awayDays?: number;
                            doneDays?: number;
                            pausedDays: number;
                            projectId: string;
                        }[];
                        pausesGone: (string | null)[];
                        rowKey: string;
                        weekdays: number;
                        workDays: number;
                        ym: string;
                    }[];
                    projects: {
                        label: string;
                        projectId: string | null;
                        projectKey?: string;
                    }[];
                };
                milestoneChanges: {
                    beforeTaskEnd: boolean;
                    calculated: boolean;
                    dateAfter: string | null;
                    dateBefore: string | null;
                    milestoneId: string;
                    name: string;
                    plannedDateAfter: string | null;
                    plannedDateBefore: string | null;
                    projectId: string;
                    projectKey: string;
                    taskEndAfter: string | null;
                    taskEndBefore: string | null;
                }[];
                projectWork: {
                    after: number | null;
                    before: number | null;
                    key: string;
                    projectId: string;
                }[];
                scheduleNotes: {
                    added: {
                        code: string;
                        key: string;
                        milestoneId: string | null;
                        projectId: string | null;
                        projectKey: string | null;
                        text: string;
                    }[];
                    after: number;
                    before: number;
                    removed: {
                        code: string;
                        key: string;
                        milestoneId: string | null;
                        projectId: string | null;
                        projectKey: string | null;
                        text: string;
                    }[];
                };
                sizeBandChanges: {
                    after: ("XS" | "S" | "M" | "L" | "XL") | null;
                    before: ("XS" | "S" | "M" | "L" | "XL") | null;
                    projectId: string;
                    projectKey: string;
                }[];
                waitChanges: {
                    endAfter: string | null;
                    endBefore: string | null;
                    name: string;
                    projectId: string;
                    projectKey: string;
                    startAfter: string | null;
                    startBefore: string | null;
                    waitId: string;
                }[];
                waitingChanges: {
                    dateAfter: string;
                    dateBefore: string;
                    dependencyId: string;
                    needBy: string | null;
                    projectId: string;
                    projectKey: string;
                    projectName: string;
                    title: string;
                    waitsOn: string;
                }[];
                workEndChanges: {
                    after: string | null;
                    before: string;
                    endDate: string;
                    projectId: string;
                    projectKey: string;
                    workingDaysLeft: number | null;
                }[];
            } | null;
            previewHash: string;
            records: {
                changes: {
                    after: unknown;
                    before: unknown;
                    path: string;
                }[];
                entity: string;
                id: string;
                index: number;
                label: string;
                op: string;
            }[];
            requiredScopes: ("read" | "propose" | "status" | "plan:write" | "admin")[];
            results: {
                entity: string;
                id: string;
                index: number;
                /** @enum {string} */
                op: "create" | "update" | "delete";
                tempId?: string;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            sideEffects: {
                after: unknown;
                before: unknown;
                entity: string;
                field: string;
                id: string;
            }[];
            valid: boolean;
            warnings: ({
                code: string;
                message: string;
                /** @constant */
                severity: "warning";
            } & {
                [key: string]: unknown;
            })[];
        };
        ChangesPreviewRequest: {
            operations: ({
                data: {
                    [key: string]: unknown;
                };
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                /** @constant */
                op: "create";
                tempId?: string;
            } | {
                data: {
                    [key: string]: unknown;
                };
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                expectedVersion?: number;
                id: string;
                /** @constant */
                op: "update";
            } | {
                detach?: boolean;
                /** @enum {string} */
                entity: "settings" | "people" | "goals" | "groups" | "events" | "projects" | "attachments" | "milestones" | "tasks" | "assignments" | "dependencies" | "waits";
                expectedVersion?: number;
                id: string;
                /** @constant */
                op: "delete";
            })[];
            previewHash?: string;
            reason?: string;
        };
        ChangesRedoData: {
            at: string | null;
            changeSetId: string | null;
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                entityId: string;
                entityType: string;
                projectId: string | null;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            idMap: {
                [key: string]: string;
            };
            redoes?: string;
            results: {
                entity: string;
                id: string;
                index: number;
                /** @enum {string} */
                op: "create" | "update" | "delete";
                tempId?: string;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            seq: number | null;
            sideEffects: {
                after: unknown;
                before: unknown;
                entity: string;
                field: string;
                id: string;
            }[];
            undoable: boolean;
            undoes?: string;
        };
        ChangesRedoRequest: {
            reason?: string;
        };
        ChangesUndoData: {
            at: string | null;
            changeSetId: string | null;
            entities: {
                /** @enum {string} */
                action: "create" | "update" | "delete" | "restore";
                entityId: string;
                entityType: string;
                projectId: string | null;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            idMap: {
                [key: string]: string;
            };
            redoes?: string;
            results: {
                entity: string;
                id: string;
                index: number;
                /** @enum {string} */
                op: "create" | "update" | "delete";
                tempId?: string;
                versionAfter: number | null;
                versionBefore: number | null;
            }[];
            seq: number | null;
            sideEffects: {
                after: unknown;
                before: unknown;
                entity: string;
                field: string;
                id: string;
            }[];
            undoable: boolean;
            undoes?: string;
        };
        ChangesUndoRequest: {
            reason?: string;
        };
        DependenciesCreateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        };
        DependenciesCreateRequest: {
            eventId?: string | null;
            milestoneId?: string | null;
            needBy?: string | null;
            ownerId?: string | null;
            ownerText?: string | null;
            reason?: string;
            resolvedOn?: string | null;
            sortOrder?: number;
            /** @enum {string} */
            status?: "open" | "resolved" | "conflict" | "superseded";
            target?: {
                milestoneId?: string | null;
                projectId: string;
            } | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            whenNote?: string | null;
            window?: {
                finish: string;
                start: string;
            } | null;
        };
        DependenciesDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        DependenciesGetData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        };
        DependenciesListData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        }[];
        DependenciesQueryData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        }[];
        DependenciesResolveData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        };
        DependenciesResolveRequest: {
            reason?: string;
            resolvedOn?: string;
        };
        DependenciesUpdateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            eventId: string | null;
            id: string;
            milestoneId: string | null;
            needBy: string | null;
            ownerId: string | null;
            ownerText: string | null;
            projectId: string;
            resolvedOn: string | null;
            sortOrder: number;
            /** @enum {string} */
            status: "open" | "resolved" | "conflict" | "superseded";
            target: ({
                milestoneId: string | null;
                projectId: string;
            } | {
                /** @constant */
                restricted: true;
            } | {
                /** @constant */
                archived: true;
            }) | null;
            title: string;
            /** @enum {string} */
            type: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            whenNote: string | null;
            window: {
                finish: string;
                start: string;
            } | null;
        };
        DependenciesUpdateRequest: {
            eventId?: string | null;
            milestoneId?: string | null;
            needBy?: string | null;
            ownerId?: string | null;
            ownerText?: string | null;
            projectId?: string;
            reason?: string;
            resolvedOn?: string | null;
            sortOrder?: number;
            /** @enum {string} */
            status?: "open" | "resolved" | "conflict" | "superseded";
            target?: {
                milestoneId?: string | null;
                projectId: string;
            } | null;
            title?: string;
            /** @enum {string} */
            type?: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            whenNote?: string | null;
            window?: {
                finish: string;
                start: string;
            } | null;
        };
        EventsCreateData: {
            blocksMilestones: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            finish: string;
            id: string;
            /** @enum {string} */
            kind: "freeze" | "holiday" | "cycle" | "other";
            name: string;
            projectIds: string[];
            /** @enum {string} */
            scope: "all" | "projects";
            start: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        EventsCreateRequest: {
            blocksMilestones?: boolean;
            /** @default null */
            description: string | null;
            finish: string;
            /** @enum {string} */
            kind: "freeze" | "holiday" | "cycle" | "other";
            name: string;
            /** @default [] */
            projectIds: string[];
            reason?: string;
            /** @enum {string} */
            scope: "all" | "projects";
            start: string;
        };
        EventsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        EventsGetData: {
            blocksMilestones: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            finish: string;
            id: string;
            /** @enum {string} */
            kind: "freeze" | "holiday" | "cycle" | "other";
            name: string;
            projectIds: string[];
            /** @enum {string} */
            scope: "all" | "projects";
            start: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        EventsListData: {
            blocksMilestones: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            finish: string;
            id: string;
            /** @enum {string} */
            kind: "freeze" | "holiday" | "cycle" | "other";
            name: string;
            projectIds: string[];
            /** @enum {string} */
            scope: "all" | "projects";
            start: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        EventsUpdateData: {
            blocksMilestones: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            finish: string;
            id: string;
            /** @enum {string} */
            kind: "freeze" | "holiday" | "cycle" | "other";
            name: string;
            projectIds: string[];
            /** @enum {string} */
            scope: "all" | "projects";
            start: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        EventsUpdateRequest: {
            blocksMilestones?: boolean;
            description?: string | null;
            finish?: string;
            /** @enum {string} */
            kind?: "freeze" | "holiday" | "cycle" | "other";
            name?: string;
            projectIds?: string[];
            reason?: string;
            /** @enum {string} */
            scope?: "all" | "projects";
            start?: string;
        };
        ExternalRefsApplyData: {
            /** @enum {string} */
            entityType: "projects" | "milestones" | "tasks";
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            label: string;
            version: number;
        };
        ExternalRefsApplyRequest: {
            /** @enum {string} */
            action: "set" | "remove";
            /** @enum {string} */
            entityType: "projects" | "milestones" | "tasks";
            expectedVersion?: number;
            id: string;
            key: string;
            note?: string | null;
            system: string;
            url?: string | null;
        };
        GoalsCreateData: {
            archived: boolean;
            color: string;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            name: string;
            outcome: string;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GoalsCreateRequest: {
            /** @default false */
            archived: boolean;
            color: string;
            name: string;
            /** @default  */
            outcome: string;
            reason?: string;
            sortOrder?: number;
        };
        GoalsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        GoalsGetData: {
            archived: boolean;
            color: string;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            name: string;
            outcome: string;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GoalsListData: {
            archived: boolean;
            color: string;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            name: string;
            outcome: string;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        GoalsReorderData: {
            archived: boolean;
            color: string;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            name: string;
            outcome: string;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        GoalsReorderRequest: {
            goalIds: string[];
            reason?: string;
        };
        GoalsUpdateData: {
            archived: boolean;
            color: string;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            id: string;
            name: string;
            outcome: string;
            sortOrder: number;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GoalsUpdateRequest: {
            archived?: boolean;
            color?: string;
            name?: string;
            outcome?: string;
            reason?: string;
            sortOrder?: number;
        };
        GroupsCreateData: {
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GroupsCreateRequest: {
            /** @default false */
            archived: boolean;
            /** @default null */
            description: string | null;
            name: string;
            reason?: string;
        };
        GroupsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        GroupsGetData: {
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GroupsListData: {
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        GroupsUpdateData: {
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        GroupsUpdateRequest: {
            archived?: boolean;
            description?: string | null;
            name?: string;
            reason?: string;
        };
        GuideGetData: {
            /** @description Markdown; the same text as the resource pp://guide. */
            text: string;
            version: string;
        };
        LookupExternalRefData: {
            /** @enum {string} */
            entityType: "projects" | "milestones" | "tasks";
            id: string;
            projectId: string;
            projectKey: string;
            ref: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            };
            refs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            status: string | null;
            title: string;
            version: number;
        }[];
        LookupReferenceData: {
            enums?: {
                [key: string]: string[];
            };
            events?: {
                blocksMilestones: boolean;
                /** Format: date-time */
                createdAt: string;
                createdBy: string | "usr_system" | "usr_owner";
                description: string | null;
                finish: string;
                id: string;
                /** @enum {string} */
                kind: "freeze" | "holiday" | "cycle" | "other";
                name: string;
                projectIds: string[];
                /** @enum {string} */
                scope: "all" | "projects";
                start: string;
                /** Format: date-time */
                updatedAt: string;
                updatedBy: string | "usr_system" | "usr_owner";
                version: number;
            }[];
            goals?: {
                archived: boolean;
                color: string;
                /** Format: date-time */
                createdAt: string;
                createdBy: string | "usr_system" | "usr_owner";
                id: string;
                name: string;
                outcome: string;
                sortOrder: number;
                /** Format: date-time */
                updatedAt: string;
                updatedBy: string | "usr_system" | "usr_owner";
                version: number;
            }[];
            groups?: {
                archived: boolean;
                /** Format: date-time */
                createdAt: string;
                createdBy: string | "usr_system" | "usr_owner";
                description: string | null;
                id: string;
                name: string;
                /** Format: date-time */
                updatedAt: string;
                updatedBy: string | "usr_system" | "usr_owner";
                version: number;
            }[];
            loadBands?: number[];
            settings?: {
                dependencySoonDays: number;
                fiscalYearStartMonth: number;
                horizonNotes: {
                    month: string;
                    note: string;
                }[];
                hoursPerDay: number;
                installationName: string | null;
                jiraBaseUrl: string | null;
                peopleOrder: string[];
                staleDaysDefault: number;
                timezone: string;
                /** @enum {string} */
                unitDisplay: "days" | "hours";
                version: number;
                windowMonths: number;
            };
            sizeBands?: {
                maxDays: number | null;
                /** @enum {string} */
                size: "XS" | "S" | "M" | "L" | "XL";
            }[];
        };
        MilestonesCreateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        MilestonesCreateRequest: {
            date?: string | null;
            dateNote?: string | null;
            deadlineType?: ("hard" | "soft") | null;
            doneWhen?: string | null;
            externalRefs?: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            /** @enum {string} */
            kind?: "milestone" | "deadline";
            name: string;
            number?: number | null;
            reason?: string;
            /** @enum {string} */
            status?: "upcoming" | "done";
        };
        MilestonesDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        MilestonesGetData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        MilestonesListData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        MilestonesQueryData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        MilestonesSetStatusData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        MilestonesSetStatusRequest: {
            reason?: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            upsertExternalRefs?: {
                key: string;
                note?: string | null;
                system: string;
                url?: string | null;
            }[];
        };
        MilestonesUpdateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            date: string | null;
            dateNote: string | null;
            deadlineType: ("hard" | "soft") | null;
            doneWhen: string | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            /** @enum {string} */
            kind: "milestone" | "deadline";
            name: string;
            /** @description Place of the milestone in its project's order, 1 to N whatever the dates; null for a deadline. It changes only when a milestone is added in front, deleted or given another number. */
            number: number | null;
            projectId: string;
            /** @enum {string} */
            status: "upcoming" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        MilestonesUpdateRequest: {
            date?: string | null;
            dateNote?: string | null;
            deadlineType?: ("hard" | "soft") | null;
            doneWhen?: string | null;
            externalRefs?: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            /** @enum {string} */
            kind?: "milestone" | "deadline";
            name?: string;
            number?: number | null;
            projectId?: string;
            reason?: string;
            /** @enum {string} */
            status?: "upcoming" | "done";
        };
        PeopleCapacityDeleteData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleCapacityListData: {
            from: string | null;
            note: string | null;
            percent: number | null;
        }[];
        PeopleCapacityReplaceData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleCapacityReplaceRequest: {
            capacity: {
                from?: string | null;
                note?: string | null;
                percent?: number | null;
            }[];
            reason?: string;
        };
        PeopleCapacitySetData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleCapacitySetRequest: {
            expectedVersion?: number;
            note?: string | null;
            percent: number | null;
            reason?: string;
        };
        PeopleCreateData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleCreateRequest: {
            /** @default true */
            active: boolean;
            aliases?: string[];
            capacity?: {
                from?: string | null;
                note?: string | null;
                percent?: number | null;
            }[];
            /** @default null */
            color: string | null;
            company?: string | null;
            /** @default null */
            email: string | null;
            /** @default null */
            fullName: string | null;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            reason?: string;
            /** @default null */
            team: string | null;
            /** @default null */
            title: string | null;
            /** @default null */
            wikiPage: string | null;
        };
        PeopleDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        PeopleGetData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleListData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            capacityNow?: number | null;
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            openAssignments?: number;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        }[];
        PeopleReorderData: {
            peopleOrder: string[];
        };
        PeopleReorderRequest: {
            personIds: string[];
            reason?: string;
        };
        PeopleRestoreData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleRestoreRequest: {
            reason?: string;
        };
        PeopleUpdateData: {
            active: boolean;
            aliases: string[];
            capacity: {
                from: string | null;
                note: string | null;
                percent: number | null;
            }[];
            color: string | null;
            company: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            email?: string | null;
            fullName: string | null;
            id: string;
            /** @enum {string} */
            kind: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name: string;
            team: string | null;
            title: string | null;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            wikiPage: string | null;
        };
        PeopleUpdateRequest: {
            active?: boolean;
            aliases?: string[];
            capacity?: {
                from?: string | null;
                note?: string | null;
                percent?: number | null;
            }[];
            color?: string | null;
            company?: string | null;
            email?: string | null;
            fullName?: string | null;
            /** @enum {string} */
            kind?: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
            name?: string;
            reason?: string;
            team?: string | null;
            title?: string | null;
            wikiPage?: string | null;
        };
        PlanDependencyTrackerData: {
            counts: {
                done: number;
                later: number;
                noOwner: number;
                nodate: number;
                open: number;
                overdue: number;
                rows: number;
                soon: number;
            };
            groups: {
                firstDependencyId: string | null;
                key: string;
                name: string;
                need: string | null;
                needCalculated: boolean;
                ownerFrom: string;
                owners: string[];
                rows: {
                    close: string;
                    dependencyId: string;
                    dependencyVersion: number;
                    landsLate: boolean;
                    milestoneId: string | null;
                    milestoneNumber: number | null;
                    need: string | null;
                    needCalculated: boolean;
                    needFrom: string;
                    notes: string[];
                    owner: string;
                    ownerFrom: string;
                    projectId: string;
                    projectKey: string;
                    projectTitle: string;
                    /** @enum {string} */
                    status: "open" | "conflict";
                    windowFinish: string | null;
                }[];
                /** @enum {string} */
                state: "overdue" | "soon" | "later" | "nodate" | "done";
                type: string;
            }[];
            soonUntil: string;
            today: string;
        };
        PlanEventsData: ({
            calculated?: boolean;
            date: string | null;
            detail: string | null;
            end: string | null;
            fromMonth: string | null;
            label: string;
            /** @enum {string} */
            level: "day" | "month";
            projectId: string | null;
            projectIds?: string[];
            refId: string;
            /** @enum {string} */
            refType: "projects" | "milestones" | "dependencies" | "events";
            refVersion: number | null;
            source: string;
            toMonth: string | null;
            /** @enum {string} */
            type: "deadline" | "milestone" | "window" | "ask" | "start" | "end";
        } & {
            [key: string]: unknown;
        })[];
        PlanFinishByData: {
            already: boolean;
            anchor: string;
            date: string;
            earlierStart: ({
                finish: string;
                /** @constant */
                possible: true;
                startDate: string;
            } | {
                /** @constant */
                possible: false;
                /** @enum {string} */
                reason: "held" | "no_work_left" | "no_days" | "no_capacity" | "counts_from_today" | "before_today";
            }) | null;
            finish: string | null;
            heldBy: {
                date: string;
                id: string;
                /** @enum {string} */
                kind: "milestone" | "wait";
                name: string;
            }[];
            lessScope: ({
                cutDays: number;
                finish: string;
                /** @constant */
                possible: true;
                remainingDays: number;
                sizeDays: number;
            } | {
                /** @constant */
                possible: false;
                /** @enum {string} */
                reason: "held" | "no_work_left" | "no_days" | "no_capacity" | "counts_from_today" | "before_today";
            }) | null;
            morePeople: ({
                allocationNeeded: number;
                allocationNow: number;
                finish: string;
                overNow: {
                    name: string;
                    personId: string;
                }[];
                peopleFirstDay: number;
                peopleNeeded: number;
                peopleNow: number;
                /** @constant */
                possible: true;
                withinLimit: boolean;
            } | {
                /** @constant */
                possible: false;
                /** @enum {string} */
                reason: "held" | "no_work_left" | "no_days" | "no_capacity" | "counts_from_today" | "before_today";
            }) | null;
            projectId: string;
            projectVersion: number;
            remainingDays: number;
            sizeDays: number;
            /** @enum {string} */
            sizeSource: "tasks" | "entered";
            startDate: string;
        };
        PlanGoalsData: {
            goals: {
                archived: boolean;
                atRisk: number;
                color: string | null;
                goalId: string;
                name: string;
                nextMilestone: {
                    calculated: boolean;
                    date: string;
                    milestoneId: string;
                    name: string;
                    number: number;
                    projectId: string;
                    version: number;
                } | null;
                outcome: string | null;
                projectCount: number;
                projects: {
                    brief: string | null;
                    displayName: string;
                    groupId: string | null;
                    key: string;
                    projectId: string;
                    rank: number | null;
                    schedule: {
                        anchor: string | null;
                        doneDays: number | null;
                        driver: ("effort" | "milestone" | "wait") | null;
                        durationWorkingDays: number | null;
                        effortFinish: string | null;
                        finish: string | null;
                        /** @enum {string} */
                        finishSource: "calculated" | "entered" | "actual";
                        governingDeadline: {
                            date: string;
                            milestoneId: string;
                            type: ("hard" | "soft") | null;
                        } | null;
                        lastMilestoneDate: string | null;
                        lastMilestoneId: string | null;
                        lastWaitEnd: string | null;
                        missing: ("start" | "size" | "allocation")[];
                        ratePerDay: number | null;
                        remainingDays: number | null;
                        sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                        sizeDays: number | null;
                        /** @enum {string} */
                        sizeSource: "tasks" | "entered" | "none";
                        start: string;
                        /** @enum {string} */
                        state: "scheduled" | "unscheduled" | "beyond-horizon";
                        waitDays: number;
                    };
                    statusLabel: string;
                    summary: string | null;
                    title: string;
                    /** @enum {string} */
                    type: "work" | "event";
                    version: number;
                }[];
                sizeDays: number;
                sortOrder: number;
                version: number;
            }[];
            noGoal: {
                projectCount: number;
                projects: {
                    brief: string | null;
                    displayName: string;
                    groupId: string | null;
                    key: string;
                    projectId: string;
                    rank: number | null;
                    schedule: {
                        anchor: string | null;
                        doneDays: number | null;
                        driver: ("effort" | "milestone" | "wait") | null;
                        durationWorkingDays: number | null;
                        effortFinish: string | null;
                        finish: string | null;
                        /** @enum {string} */
                        finishSource: "calculated" | "entered" | "actual";
                        governingDeadline: {
                            date: string;
                            milestoneId: string;
                            type: ("hard" | "soft") | null;
                        } | null;
                        lastMilestoneDate: string | null;
                        lastMilestoneId: string | null;
                        lastWaitEnd: string | null;
                        missing: ("start" | "size" | "allocation")[];
                        ratePerDay: number | null;
                        remainingDays: number | null;
                        sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                        sizeDays: number | null;
                        /** @enum {string} */
                        sizeSource: "tasks" | "entered" | "none";
                        start: string;
                        /** @enum {string} */
                        state: "scheduled" | "unscheduled" | "beyond-horizon";
                        waitDays: number;
                    };
                    statusLabel: string;
                    summary: string | null;
                    title: string;
                    /** @enum {string} */
                    type: "work" | "event";
                    version: number;
                }[];
            };
        };
        PlanHealthData: {
            checks: {
                findingCount?: number;
                findings: {
                    code: string;
                    entity: string | null;
                    entityId: string | null;
                    message: string;
                    params: {
                        [key: string]: unknown;
                    };
                    projectId: string | null;
                    /** @enum {string} */
                    severity: "warning" | "info";
                }[];
                id: string;
                label: string;
                /** @enum {string} */
                status: "pass" | "fail" | "info";
                truncated?: boolean;
            }[];
            counts: {
                info: number;
                warning: number;
            };
            ok: boolean;
            today: string;
            window: {
                from: string;
                to: string;
            };
        };
        PlanLoadData: {
            bands: number[];
            contributions?: {
                activeDays: number | null;
                allocated: number;
                allocationPercent: number | null;
                assignmentId: string | null;
                assignmentVersion: number | null;
                availableWeekdays: number;
                from: string | null;
                label: string;
                noSchedule: boolean;
                projectId: string | null;
                projectKey?: string;
                projectVersion: number | null;
                restricted: boolean;
                rowKey: string;
                to: string | null;
                weekdays: number;
                workDays: number;
                ym: string;
            }[];
            months: {
                end: string;
                fiscalLabel: string;
                fiscalQuarter: number;
                fiscalYear: number;
                index: number;
                label: string;
                start: string;
                weekdays: number;
                ym: string;
            }[];
            overAllocated: string[];
            pauses?: {
                assignmentId: string | null;
                awayDays?: number;
                doneDays?: number;
                label: string;
                pausedDays: number;
                projectId: string;
                projectKey?: string;
                rowKey: string;
                ym: string;
            }[];
            quarters: {
                endMonth: number;
                fiscalYear: number;
                index: number;
                label: string;
                quarter: number;
                range: string;
                startMonth: number;
            }[];
            rows: {
                allocated: number[];
                allocatedAll?: number[];
                assigned: boolean[];
                availability: (number | null)[];
                availabilityChanges: {
                    from: string;
                    percent: number | null;
                }[][];
                availabilityToday: number | null;
                availableDays: number[];
                band: ("none" | "light" | "under" | "full" | "heavy" | "over" | "critical")[];
                cell: string[];
                key: string;
                kind: string;
                name: string;
                over: boolean[];
                overMonths: string[];
                peakAllocated: number;
                personId: string;
                personVersion: number;
                qAllocated: number[];
                qBand: ("none" | "light" | "under" | "full" | "heavy" | "over" | "critical")[];
                qCell: string[];
                qOver: boolean[];
                workDays: number[];
            }[];
            team: number[];
            teamAvailableDays: number[];
            teamQ: number[];
            unownedProjectIds: string[];
            /** @enum {string} */
            variant: "low" | "mid" | "high";
        };
        PlanPersonData: {
            assignments?: {
                allocationPercent: number | null;
                assignmentId: string;
                assignmentVersion: number;
                effectivePeriod: {
                    from: string;
                    to: string | null;
                } | null;
                projectId: string;
                projectKey: string;
                role: string | null;
                title: string;
            }[];
            capacity?: {
                [key: string]: unknown;
            }[];
            dependenciesOwned?: {
                dependencyId: string;
                dependencyVersion: number;
                need: string | null;
                needCalculated: boolean;
                state: string;
                title: string;
            }[];
            load?: {
                allocated: number[];
                allocatedAll?: number[];
                assigned: boolean[];
                availability: (number | null)[];
                availabilityChanges: {
                    from: string;
                    percent: number | null;
                }[][];
                availabilityToday: number | null;
                availableDays: number[];
                band: ("none" | "light" | "under" | "full" | "heavy" | "over" | "critical")[];
                cell: string[];
                contributions: {
                    activeDays: number | null;
                    allocated: number;
                    allocationPercent: number | null;
                    assignmentId: string | null;
                    assignmentVersion: number | null;
                    availableWeekdays: number;
                    from: string | null;
                    label: string;
                    noSchedule: boolean;
                    projectId: string | null;
                    projectKey?: string;
                    projectVersion: number | null;
                    restricted: boolean;
                    rowKey: string;
                    to: string | null;
                    weekdays: number;
                    workDays: number;
                    ym: string;
                }[];
                key: string;
                kind: string;
                name: string;
                over: boolean[];
                overMonths: string[];
                pauses?: {
                    assignmentId: string | null;
                    awayDays?: number;
                    doneDays?: number;
                    label: string;
                    pausedDays: number;
                    projectId: string;
                    projectKey?: string;
                    rowKey: string;
                    ym: string;
                }[];
                peakAllocated: number;
                personId: string;
                personVersion: number;
                qAllocated: number[];
                qBand: ("none" | "light" | "under" | "full" | "heavy" | "over" | "critical")[];
                qCell: string[];
                qOver: boolean[];
                workDays: number[];
            };
            person: {
                id: string;
                version: number;
            } & {
                [key: string]: unknown;
            };
        };
        PlanProjectData: {
            datedItems: ({
                calculated?: boolean;
                date: string | null;
                detail: string | null;
                end: string | null;
                fromMonth: string | null;
                label: string;
                /** @enum {string} */
                level: "day" | "month";
                projectId: string | null;
                projectIds?: string[];
                refId: string;
                /** @enum {string} */
                refType: "projects" | "milestones" | "dependencies" | "events";
                refVersion: number | null;
                source: string;
                toMonth: string | null;
                /** @enum {string} */
                type: "deadline" | "milestone" | "window" | "ask" | "start" | "end";
            } & {
                [key: string]: unknown;
            })[];
            deadlines: {
                date: string;
                governing: boolean;
                id: string;
                milestoneId: string;
                name: string;
                /** @enum {string} */
                status: "upcoming" | "done";
                type: ("hard" | "soft") | null;
                version: number;
                x: number;
            }[];
            dependencies: {
                [key: string]: unknown;
            }[];
            milestones: ({
                id: string;
                plannedDate: string | null;
                statusLabel: string;
                taskEnd: string | null;
                taskIds: string[];
                version: number;
            } & {
                [key: string]: unknown;
            })[];
            people: {
                allocationPercent: number | null;
                assignmentId: string;
                assignmentVersion: number;
                availability: number | null;
                effectivePeriod: {
                    from: string;
                    to: string | null;
                } | null;
                kind: string;
                name: string;
                personId: string;
                role: string | null;
            }[];
            project: {
                id: string;
                version: number;
            } & {
                [key: string]: unknown;
            };
            schedule: {
                anchor: string | null;
                doneDays: number | null;
                driver: ("effort" | "milestone" | "wait") | null;
                durationWorkingDays: number | null;
                effortFinish: string | null;
                finish: string | null;
                /** @enum {string} */
                finishSource: "calculated" | "entered" | "actual";
                governingDeadline: {
                    date: string;
                    milestoneId: string;
                    type: ("hard" | "soft") | null;
                } | null;
                lastMilestoneDate: string | null;
                lastMilestoneId: string | null;
                lastWaitEnd: string | null;
                missing: ("start" | "size" | "allocation")[];
                ratePerDay: number | null;
                remainingDays: number | null;
                sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                sizeDays: number | null;
                /** @enum {string} */
                sizeSource: "tasks" | "entered" | "none";
                start: string;
                /** @enum {string} */
                state: "scheduled" | "unscheduled" | "beyond-horizon";
                waitDays: number;
            } | null;
            scheduleNotes: {
                code: string;
                entity: {
                    id: string;
                    name: string;
                    /** @enum {string} */
                    type: "milestones" | "projects" | "people";
                    version: number;
                };
                key: string;
                milestoneId: string | null;
                params: {
                    [key: string]: string | number;
                };
                personId: string | null;
                projectId: string | null;
                text: string;
            }[];
            tasks: ({
                id: string;
                milestoneId: string | null;
                version: number;
            } & {
                [key: string]: unknown;
            })[];
        };
        PlanProjectsData: {
            counts: {
                deadlines: number;
                dependenciesOpen: number;
                milestones: number;
                tasks: number;
                tasksDone: number;
            };
            displayName: string;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupHeading: boolean;
            groupId: string | null;
            groupName: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote?: string | null;
            id: string;
            key: string;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestone: {
                calculated: boolean;
                date: string;
                id: string;
                name: string;
                number: number;
                version: number;
            } | null;
            noteCount: number;
            people: {
                allocationPercent: number | null;
                assignmentId: string;
                assignmentVersion: number;
                kind: string;
                name: string;
                personId: string;
            }[];
            planTitle: string | null;
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            schedule: {
                anchor: string | null;
                doneDays: number | null;
                driver: ("effort" | "milestone" | "wait") | null;
                durationWorkingDays: number | null;
                effortFinish: string | null;
                finish: string | null;
                /** @enum {string} */
                finishSource: "calculated" | "entered" | "actual";
                governingDeadline: {
                    date: string;
                    milestoneId: string;
                    type: ("hard" | "soft") | null;
                } | null;
                lastMilestoneDate: string | null;
                lastMilestoneId: string | null;
                lastWaitEnd: string | null;
                missing: ("start" | "size" | "allocation")[];
                ratePerDay: number | null;
                remainingDays: number | null;
                sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                sizeDays: number | null;
                /** @enum {string} */
                sizeSource: "tasks" | "entered" | "none";
                start: string;
                /** @enum {string} */
                state: "scheduled" | "unscheduled" | "beyond-horizon";
                waitDays: number;
            };
            sizeDays: number | null;
            startDate: string | null;
            statusLabel: string;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            updatedAt: string;
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
            who: string[];
        }[];
        PlanQuartersData: {
            noStart: {
                goalIds: string[];
                groupId: string | null;
                items: ({
                    calculated?: boolean;
                    date: string | null;
                    detail: string | null;
                    end: string | null;
                    fromMonth: string | null;
                    label: string;
                    /** @enum {string} */
                    level: "day" | "month";
                    projectId: string | null;
                    projectIds?: string[];
                    refId: string;
                    /** @enum {string} */
                    refType: "projects" | "milestones" | "dependencies" | "events";
                    refVersion: number | null;
                    source: string;
                    toMonth: string | null;
                    /** @enum {string} */
                    type: "deadline" | "milestone" | "window" | "ask" | "start" | "end";
                } & {
                    [key: string]: unknown;
                })[];
                key: string;
                missing: ("start" | "size" | "allocation")[];
                projectId: string;
                sizeText: string;
                team: string;
                title: string;
                /** @enum {string} */
                type: "work" | "event";
                version: number;
            }[];
            quarters: {
                end: string;
                projectCount: number;
                projects: {
                    goalIds: string[];
                    groupId: string | null;
                    items: ({
                        calculated?: boolean;
                        date: string | null;
                        detail: string | null;
                        end: string | null;
                        fromMonth: string | null;
                        label: string;
                        /** @enum {string} */
                        level: "day" | "month";
                        projectId: string | null;
                        projectIds?: string[];
                        refId: string;
                        /** @enum {string} */
                        refType: "projects" | "milestones" | "dependencies" | "events";
                        refVersion: number | null;
                        source: string;
                        toMonth: string | null;
                        /** @enum {string} */
                        type: "deadline" | "milestone" | "window" | "ask" | "start" | "end";
                    } & {
                        [key: string]: unknown;
                    })[];
                    key: string;
                    projectId: string;
                    schedule: {
                        anchor: string | null;
                        doneDays: number | null;
                        driver: ("effort" | "milestone" | "wait") | null;
                        durationWorkingDays: number | null;
                        effortFinish: string | null;
                        finish: string | null;
                        /** @enum {string} */
                        finishSource: "calculated" | "entered" | "actual";
                        governingDeadline: {
                            date: string;
                            milestoneId: string;
                            type: ("hard" | "soft") | null;
                        } | null;
                        lastMilestoneDate: string | null;
                        lastMilestoneId: string | null;
                        lastWaitEnd: string | null;
                        missing: ("start" | "size" | "allocation")[];
                        ratePerDay: number | null;
                        remainingDays: number | null;
                        sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                        sizeDays: number | null;
                        /** @enum {string} */
                        sizeSource: "tasks" | "entered" | "none";
                        start: string;
                        /** @enum {string} */
                        state: "scheduled" | "unscheduled" | "beyond-horizon";
                        waitDays: number;
                    };
                    sizeText: string;
                    status: string;
                    team: string;
                    title: string;
                    /** @enum {string} */
                    type: "work" | "event";
                    version: number;
                }[];
                quarter: {
                    endMonth: number;
                    fiscalYear: number;
                    index: number;
                    label: string;
                    quarter: number;
                    range: string;
                    startMonth: number;
                };
                start: string;
            }[];
            tail: {
                projectsContinuingPastLastQuarter: number;
            };
        };
        PlanRoadmapData: {
            datedItems?: ({
                calculated?: boolean;
                date: string | null;
                detail: string | null;
                end: string | null;
                fromMonth: string | null;
                label: string;
                /** @enum {string} */
                level: "day" | "month";
                projectId: string | null;
                projectIds?: string[];
                refId: string;
                /** @enum {string} */
                refType: "projects" | "milestones" | "dependencies" | "events";
                refVersion: number | null;
                source: string;
                toMonth: string | null;
                /** @enum {string} */
                type: "deadline" | "milestone" | "window" | "ask" | "start" | "end";
            } & {
                [key: string]: unknown;
            })[];
            events: {
                blocksMilestones: boolean;
                finish: string;
                id: string;
                kind: string;
                name: string;
                projectIds: string[];
                scope: string;
                start: string;
                version: number;
            }[];
            months: {
                end: string;
                fiscalLabel: string;
                fiscalQuarter: number;
                fiscalYear: number;
                index: number;
                label: string;
                start: string;
                weekdays: number;
                ym: string;
            }[];
            rows: ({
                groupId: string | null;
                name: string;
                projectCount: number;
                /** @constant */
                type: "group";
            } | {
                project: {
                    deadlines: {
                        date: string;
                        governing: boolean;
                        id: string;
                        milestoneId: string;
                        name: string;
                        /** @enum {string} */
                        status: "upcoming" | "done";
                        type: ("hard" | "soft") | null;
                        version: number;
                        x: number;
                    }[];
                    dependencies: {
                        close: string;
                        id: string;
                        landsLate: boolean;
                        milestoneId: string | null;
                        need: string | null;
                        notes: string[];
                        state: string;
                        status: string;
                        target: {
                            /** @constant */
                            archived?: true;
                            milestoneId: string | null;
                            projectId: string | null;
                            /** @constant */
                            restricted?: true;
                        } | null;
                        title: string;
                        type: string;
                        version: number;
                    }[];
                    displayName: string;
                    empty: boolean;
                    epic: string | null;
                    geometry: {
                        deadlineMarks: {
                            date: string;
                            governing: boolean;
                            milestoneId: string;
                            type: ("hard" | "soft") | null;
                            x: number;
                        }[];
                        endsAfterWindow: boolean;
                        left: number;
                        missing: ("start" | "size" | "allocation")[];
                        openEnded: boolean;
                        outsideWindow: boolean;
                        startsBeforeWindow: boolean;
                        unscheduled: boolean;
                        width: number;
                    };
                    goalIds: string[];
                    groupId: string | null;
                    health: string;
                    id: string;
                    key: string;
                    lifecycle: string;
                    milestones: {
                        date: string | null;
                        id: string;
                        milestoneId: string;
                        name: string;
                        number: number;
                        plannedDate: string | null;
                        /** @enum {string} */
                        state: "done" | "late" | "open";
                        status: string;
                        statusLabel: string;
                        taskIds: string[];
                        version: number;
                        x: number | null;
                    }[];
                    milestonesOutsideRange: number;
                    noteCount: number;
                    notes: {
                        code: string;
                        entity: {
                            id: string;
                            /** @enum {string} */
                            type: "milestones" | "projects" | "people";
                            version: number;
                        };
                        key: string;
                        milestoneId: string | null;
                        text: string;
                    }[];
                    people: {
                        allocationPercent: number | null;
                        assignmentId: string;
                        assignmentVersion: number;
                        kind: string;
                        name: string;
                        personId: string;
                    }[];
                    projectId: string;
                    rank: number | null;
                    schedule: {
                        anchor: string | null;
                        doneDays: number | null;
                        driver: ("effort" | "milestone" | "wait") | null;
                        durationWorkingDays: number | null;
                        effortFinish: string | null;
                        finish: string | null;
                        /** @enum {string} */
                        finishSource: "calculated" | "entered" | "actual";
                        governingDeadline: {
                            date: string;
                            milestoneId: string;
                            type: ("hard" | "soft") | null;
                        } | null;
                        lastMilestoneDate: string | null;
                        lastMilestoneId: string | null;
                        lastWaitEnd: string | null;
                        missing: ("start" | "size" | "allocation")[];
                        ratePerDay: number | null;
                        remainingDays: number | null;
                        sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                        sizeDays: number | null;
                        /** @enum {string} */
                        sizeSource: "tasks" | "entered" | "none";
                        start: string;
                        /** @enum {string} */
                        state: "scheduled" | "unscheduled" | "beyond-horizon";
                        waitDays: number;
                    };
                    statusLabel: string;
                    title: string;
                    /** @enum {string} */
                    type: "work" | "event";
                    version: number;
                    waits: {
                        days: number;
                        endDate: string;
                        endsAfterWindow: boolean;
                        firstDay: string;
                        id: string;
                        left: number;
                        name: string;
                        startDate: string;
                        startsBeforeWindow: boolean;
                        version: number;
                        waitId: string;
                        width: number;
                    }[];
                };
                /** @constant */
                type: "project";
            })[];
            today: string;
        };
        PlanScheduleNotesData: {
            counts: {
                byCode: {
                    [key: string]: number;
                };
                total: number;
            };
            notes: {
                calculated: boolean;
                code: string;
                date: string | null;
                entity: {
                    id: string;
                    name: string;
                    /** @enum {string} */
                    type: "milestones" | "projects" | "people";
                    version: number;
                };
                key: string;
                milestoneId: string | null;
                params: {
                    [key: string]: string | number;
                };
                personId: string | null;
                projectId: string | null;
                projectKey: string | null;
                text: string;
            }[];
        };
        PlanSizingData: {
            assignments: {
                activeOnAnchor: boolean;
                allocationPercent: number | null;
                assignmentId: string;
                assignmentVersion: number;
                availability: number;
                availabilitySet: boolean;
                kind: string;
                name: string;
                personId: string | null;
                ratePerDay: number;
            }[];
            bands: {
                maxDays: number | null;
                /** @enum {string} */
                size: "XS" | "S" | "M" | "L" | "XL";
            }[];
            closure: {
                [key: string]: unknown;
            } | null;
            enteredRemainingDays: number | null;
            enteredSizeDays: number | null;
            lifecycle: string;
            milestones: {
                date: string | null;
                milestoneId: string;
                milestoneVersion: number;
                name: string;
                number: number | null;
                plannedDate: string | null;
                status: string;
                taskEnd: string | null;
            }[];
            missing: ("start" | "size" | "allocation")[];
            projectId: string;
            projectVersion: number;
            rateChangesOn: string | null;
            referenceDay: string | null;
            remainingAsOf: string | null;
            schedule: {
                anchor: string | null;
                doneDays: number | null;
                driver: ("effort" | "milestone" | "wait") | null;
                durationWorkingDays: number | null;
                effortFinish: string | null;
                finish: string | null;
                /** @enum {string} */
                finishSource: "calculated" | "entered" | "actual";
                governingDeadline: {
                    date: string;
                    milestoneId: string;
                    type: ("hard" | "soft") | null;
                } | null;
                lastMilestoneDate: string | null;
                lastMilestoneId: string | null;
                lastWaitEnd: string | null;
                missing: ("start" | "size" | "allocation")[];
                ratePerDay: number | null;
                remainingDays: number | null;
                sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                sizeDays: number | null;
                /** @enum {string} */
                sizeSource: "tasks" | "entered" | "none";
                start: string;
                /** @enum {string} */
                state: "scheduled" | "unscheduled" | "beyond-horizon";
                waitDays: number;
            } | null;
            taskSum: number | null;
            tasks: {
                counted: boolean;
                done: boolean;
                effortDays: number | null;
                name: string;
                taskId: string;
                taskVersion: number;
            }[];
            /** @enum {string} */
            type: "work" | "event";
            waits: {
                days: number;
                endDate: string;
                firstDay: string;
                name: string;
                startDate: string;
                waitId: string;
                waitVersion: number;
            }[];
        };
        PlanSummaryData: {
            counts: {
                assignments: {
                    noAllocation: number;
                    total: number;
                    withAllocation: number;
                };
                byHealth: {
                    "at-risk": number;
                    "off-track": number;
                    "on-track": number;
                };
                byLifecycle: {
                    active: number;
                    paused: number;
                    proposed: number;
                };
                datedItems: number;
                milestones: {
                    deadlines: number;
                    done: number;
                    total: number;
                    upcoming: number;
                    withoutDate: number;
                };
                notInPlan: {
                    cancelled: number;
                    complete: number;
                    deferred: number;
                };
                people: {
                    placeholder: number;
                    team: number;
                };
                projectsInPlan: number;
                schedules: {
                    beyondHorizon: number;
                    scheduled: number;
                    unscheduled: number;
                };
                tasks: {
                    done: number;
                    inProgress: number;
                    notStarted: number;
                    total: number;
                    unsized: number;
                };
            };
            dependencies: {
                done: number;
                later: number;
                noOwner: number;
                nodate: number;
                open: number;
                overdue: number;
                overdueGroups: {
                    key: string;
                    name: string;
                    need: string | null;
                    needCalculated: boolean;
                    owners: string[];
                    type: string;
                }[];
                rows: number;
                soon: number;
                soonDays: number;
                soonGroups: {
                    key: string;
                    name: string;
                    need: string | null;
                    needCalculated: boolean;
                    owners: string[];
                    type: string;
                }[];
                soonUntil: string;
            };
            feedCursor: string;
            gaps: {
                noEpic: {
                    key: string;
                    projectId: string;
                    title: string;
                    version: number;
                }[];
                noOneAssigned: {
                    key: string;
                    projectId: string;
                    title: string;
                    version: number;
                }[];
                noTasks: {
                    key: string;
                    projectId: string;
                    title: string;
                    version: number;
                }[];
            };
            groups: {
                groupId: string;
                name: string;
                projectCount: number;
            }[];
            health: {
                checks: {
                    findingCount: number;
                    id: string;
                    label: string;
                    /** @enum {string} */
                    status: "pass" | "fail" | "info";
                }[];
                counts: {
                    info: number;
                    warning: number;
                };
                ok: boolean;
            };
            load: {
                months: string[];
                overAllocatedPeople: {
                    key: string;
                    months: {
                        allocated: number;
                        ym: string;
                    }[];
                    name: string;
                    peak: number;
                }[];
                peakTeamWork: {
                    workDays: number;
                    ym: string;
                };
                team: number[];
            };
            needsDecision?: {
                openProposals: number;
            };
            order: {
                groupId: string | null;
                groupName: string | null;
                key: string;
                projectId: string;
                rank: number | null;
                schedule: {
                    anchor: string | null;
                    doneDays: number | null;
                    driver: ("effort" | "milestone" | "wait") | null;
                    durationWorkingDays: number | null;
                    effortFinish: string | null;
                    finish: string | null;
                    /** @enum {string} */
                    finishSource: "calculated" | "entered" | "actual";
                    governingDeadline: {
                        date: string;
                        milestoneId: string;
                        type: ("hard" | "soft") | null;
                    } | null;
                    lastMilestoneDate: string | null;
                    lastMilestoneId: string | null;
                    lastWaitEnd: string | null;
                    missing: ("start" | "size" | "allocation")[];
                    ratePerDay: number | null;
                    remainingDays: number | null;
                    sizeBand: ("XS" | "S" | "M" | "L" | "XL") | null;
                    sizeDays: number | null;
                    /** @enum {string} */
                    sizeSource: "tasks" | "entered" | "none";
                    start: string;
                    /** @enum {string} */
                    state: "scheduled" | "unscheduled" | "beyond-horizon";
                    waitDays: number;
                };
                title: string;
                /** @enum {string} */
                type: "work" | "event";
                version: number;
            }[];
            overAllocated: {
                months: number;
                people: number;
            };
            overdueMilestones: number;
            scheduleNotes: {
                byCode: {
                    [key: string]: number;
                };
                count: number;
            };
            version: string;
            warnings: {
                [key: string]: unknown;
            }[];
            window: {
                firstMonthLabel: string;
                from: string;
                lastMonthLabel: string;
                to: string;
            };
        };
        Problem: {
            code: string;
            detail: string;
            errors?: {
                code: string;
                entity?: string;
                entityId?: string | null;
                message: string;
                operationIndex?: number;
                params?: {
                    [key: string]: unknown;
                };
                path: string;
                projectId?: string | null;
                /** @enum {string} */
                source: "body" | "query" | "path" | "header";
            }[];
            instance: string;
            requestId: string;
            status: number;
            title: string;
            type: string;
        } & {
            [key: string]: unknown;
        };
        ProblemError: {
            code: string;
            entity?: string;
            entityId?: string | null;
            message: string;
            operationIndex?: number;
            params?: {
                [key: string]: unknown;
            };
            path: string;
            projectId?: string | null;
            /** @enum {string} */
            source: "body" | "query" | "path" | "header";
        };
        ProjectsActivateData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsActivateRequest: {
            reason?: string;
        };
        ProjectsArchiveData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsArchiveRequest: {
            reason?: string;
        };
        ProjectsCancelData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsCancelRequest: {
            date?: string;
            outcome?: string;
            reason?: string;
        };
        ProjectsCompleteData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsCompleteRequest: {
            date?: string;
            outcome?: string;
            reason?: string;
        };
        ProjectsCreateData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsCreateRequest: {
            brief?: string | null;
            closure?: {
                date?: string;
                outcome?: string | null;
            };
            epic?: string | null;
            finishDate?: string | null;
            goalIds?: string[];
            groupId?: string | null;
            /** @enum {string} */
            health?: "on-track" | "at-risk" | "off-track";
            healthNote?: string | null;
            key: string;
            /** @enum {string} */
            lifecycle?: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            planTitle?: string | null;
            rank?: number | null;
            reason?: string;
            remainingDays?: number | null;
            restrictedTo?: string[];
            sizeDays?: number | null;
            startDate?: string | null;
            summary?: string | null;
            tags?: string[];
            title: string;
            /** @enum {string} */
            type?: "work" | "event";
            /** @enum {string} */
            visibility?: "normal" | "restricted";
        };
        ProjectsDeferData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsDeferRequest: {
            date?: string;
            outcome?: string;
            reason?: string;
        };
        ProjectsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        ProjectsGetData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsListData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        }[];
        ProjectsPauseData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsPauseRequest: {
            healthNote?: string;
            reason?: string;
        };
        ProjectsRenameKeyData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsRenameKeyRequest: {
            key: string;
            reason?: string;
        };
        ProjectsReopenData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsReopenRequest: {
            /** @enum {string} */
            lifecycle?: "proposed" | "active" | "paused";
            rank?: number | null;
            reason?: string;
        };
        ProjectsRestoreData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsRestoreRequest: {
            rank?: number;
            reason?: string;
        };
        ProjectsResumeData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsResumeRequest: {
            reason?: string;
        };
        ProjectsUnarchiveData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsUnarchiveRequest: {
            reason?: string;
        };
        ProjectsUpdateData: {
            archived: boolean;
            brief: string | null;
            closure: {
                date: string;
                /** @enum {string} */
                kind: "complete" | "deferred" | "cancelled";
                outcome: string;
                previousRank: number | null;
            } | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            deletedAt: string | null;
            epic: string | null;
            finishDate: string | null;
            goalIds: string[];
            groupId: string | null;
            /** @enum {string} */
            health: "on-track" | "at-risk" | "off-track";
            healthNote: string | null;
            id: string;
            key: string;
            legacy: {
                page: string;
            } | null;
            /** @enum {string} */
            lifecycle: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            nextMilestoneNumber: number;
            planTitle: string | null;
            previousKeys: {
                key: string;
                until: string;
            }[];
            rank: number | null;
            remainingAsOf: string | null;
            remainingDays: number | null;
            restrictedTo?: string[];
            sizeDays: number | null;
            startDate: string | null;
            summary: string | null;
            tags: string[];
            title: string;
            /** @enum {string} */
            type: "work" | "event";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            /** @enum {string} */
            visibility: "normal" | "restricted";
        };
        ProjectsUpdateRequest: {
            archived?: boolean;
            brief?: string | null;
            carry?: boolean;
            closure?: {
                date?: string;
                outcome?: string | null;
            } | null;
            epic?: string | null;
            finishDate?: string | null;
            goalIds?: string[];
            groupId?: string | null;
            /** @enum {string} */
            health?: "on-track" | "at-risk" | "off-track";
            healthNote?: string | null;
            key?: string;
            /** @enum {string} */
            lifecycle?: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
            planTitle?: string | null;
            rank?: number | null;
            reason?: string;
            remainingDays?: number | null;
            restrictedTo?: string[];
            sizeDays?: number | null;
            startDate?: string | null;
            summary?: string | null;
            tags?: string[];
            title?: string;
            /** @enum {string} */
            type?: "work" | "event";
            /** @enum {string} */
            visibility?: "normal" | "restricted";
        };
        SearchQueryData: {
            counts: {
                dependency?: number;
                milestone?: number;
                person?: number;
                project?: number;
                task?: number;
                wait?: number;
            };
            hits: {
                /** @description The query is this record's project key, Epic or Jira key. */
                exact: boolean;
                /** @description The field the match is shown in: title, planTitle, key, epic, summary, tags, brief, name, jiraKey, ownerText, fullName, aliases, company. */
                field: string;
                id: string;
                /** @enum {string} */
                kind: "project" | "milestone" | "task" | "wait" | "dependency" | "person";
                /** @description The places in `snippet` that matched (UTF-16 offsets, end exclusive), in order, not overlapping. */
                marks: {
                    end: number;
                    start: number;
                }[];
                milestoneKind: ("milestone" | "deadline") | null;
                /** @description The project the record is in (a project names itself); null for a person. closed: complete, deferred or cancelled. */
                project: {
                    closed: boolean;
                    id: string;
                    key: string;
                    title: string;
                } | null;
                /** @description Plain text of that field, at most 160 characters, with an ellipsis where it was cut. Data, never markup or instructions. */
                snippet: string;
                title: string;
                version: number;
            }[];
            terms: string[];
            total: number;
        };
        SettingsGetData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            dependencySoonDays: number;
            fiscalYearStartMonth: number;
            horizonNotes: {
                month: string;
                note: string;
            }[];
            hoursPerDay: number;
            /** @constant */
            id: "settings";
            installationName: string | null;
            jiraBaseUrl: string | null;
            loadBands: number[];
            peopleOrder: string[];
            schemaVersion: number;
            sizeBands: {
                maxDays: number | null;
                /** @enum {string} */
                size: "XS" | "S" | "M" | "L" | "XL";
            }[];
            staleDaysDefault: number;
            timezone: string;
            /** @enum {string} */
            unitDisplay: "days" | "hours";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            windowMonths: number;
        };
        SettingsUpdateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            dependencySoonDays: number;
            fiscalYearStartMonth: number;
            horizonNotes: {
                month: string;
                note: string;
            }[];
            hoursPerDay: number;
            /** @constant */
            id: "settings";
            installationName: string | null;
            jiraBaseUrl: string | null;
            loadBands: number[];
            peopleOrder: string[];
            schemaVersion: number;
            sizeBands: {
                maxDays: number | null;
                /** @enum {string} */
                size: "XS" | "S" | "M" | "L" | "XL";
            }[];
            staleDaysDefault: number;
            timezone: string;
            /** @enum {string} */
            unitDisplay: "days" | "hours";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
            windowMonths: number;
        };
        SettingsUpdateRequest: {
            dependencySoonDays?: number;
            fiscalYearStartMonth?: number;
            horizonNotes?: {
                month: string;
                note: string;
            }[];
            hoursPerDay?: number;
            installationName?: string | null;
            jiraBaseUrl?: string | null;
            loadBands?: number[];
            peopleOrder?: string[];
            previewHash?: string;
            reason?: string;
            sizeBands?: {
                maxDays: number | null;
                /** @enum {string} */
                size: "XS" | "S" | "M" | "L" | "XL";
            }[];
            staleDaysDefault?: number;
            timezone?: string;
            /** @enum {string} */
            unitDisplay?: "days" | "hours";
            windowMonths?: number;
        };
        SystemBackupStatusData: {
            ageHours: number | null;
            backupName: string | null;
            configured: boolean;
            fresh: boolean;
            lastSuccessAt: string | null;
            macCopy: {
                checkedAt: string | null;
                holdsNewest: boolean | null;
                newestSet: string | null;
                sets: number | null;
                silentDays: number | null;
                /** @enum {string} */
                state: "ok" | "quarantined" | "pull_failed" | "stale" | "never" | "unreadable";
            };
            maxAgeHours: number;
            /** @enum {string} */
            state: "success" | "failed" | "running" | "interrupted" | "unknown" | "not_configured";
        };
        SystemLiveData: {
            /** @constant */
            status: "ok";
        };
        SystemReadyData: {
            /** @constant */
            status: "ok";
        };
        SystemReadyFailure: {
            /** @constant */
            status: "fail";
        };
        SystemStatusData: {
            app: {
                apiVersion: string;
                commit: string;
                /** @enum {string} */
                environment: "development" | "test" | "production";
                expectedSchemaVersion: number;
                lastMigration: {
                    /** Format: date-time */
                    appliedAt: string;
                    id: string;
                } | null;
                logLevel: string;
                pendingMigrations: string[];
                schemaVersion: number | null;
                /** Format: date-time */
                startedAt: string;
                uptimeSeconds: number;
                version: string;
            };
            auth: {
                sessions: number | null;
            };
            backup: {
                ageHours: number | null;
                configured: boolean;
                fresh: boolean;
                lastSuccessAt: string | null;
                /** @enum {string} */
                macCopy: "ok" | "quarantined" | "pull_failed" | "stale" | "never" | "unreadable";
                maxAgeHours: number;
                /** @enum {string} */
                state: "success" | "failed" | "running" | "interrupted" | "unknown" | "not_configured";
            };
            database: {
                collections: {
                    count: number;
                    name: string;
                }[];
                reachable: boolean;
                sizeBytes: number | null;
            };
            events: {
                last24h: {
                    errors: number;
                    failedLogins: number;
                    forbidden: number;
                    rateLimitHits: number;
                    refusedTokens: number;
                    /** Format: date-time */
                    since: string;
                    throttledLogins: number;
                };
            };
            notices: string[];
            rateLimits: {
                enabled: boolean;
                perAddress: number;
                session: {
                    heavy: number;
                    read: number;
                    write: number;
                };
                token: {
                    heavy: number;
                    inFlight: number;
                    read: number;
                    write: number;
                };
                tokenInFlightNow: number;
            };
            runtime: {
                freeDiskBytes: number | null;
                mongodb: string | null;
                node: string;
            };
            switches: {
                apiToken: boolean;
                mcpEnabled: boolean;
                mcpReadOnly: boolean;
                nonDefaultLimits: {
                    default: number;
                    name: string;
                    value: number;
                }[];
            };
        };
        SystemVersionData: {
            apiVersion: string;
            appVersion: string;
            build: string;
            installationName: string | null;
            /** Format: date-time */
            serverTime: string;
        };
        TasksCreateData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        TasksCreateRequest: {
            actualFinish?: string | null;
            description?: string | null;
            effortDays?: number | null;
            externalRefs?: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            milestoneId?: string | null;
            name: string;
            reason?: string;
            sortOrder?: number;
            /** @enum {string} */
            status?: "not-started" | "in-progress" | "done";
        };
        TasksDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        TasksGetData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        TasksListData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        TasksQueryData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        TasksReorderData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        TasksReorderRequest: {
            reason?: string;
            taskIds: string[];
        };
        TasksSetStatusData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        TasksSetStatusRequest: {
            actualFinish?: string;
            reason?: string;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            upsertExternalRefs?: {
                key: string;
                note?: string | null;
                system: string;
                url?: string | null;
            }[];
        };
        TasksUpdateData: {
            actualFinish: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            description: string | null;
            effortDays: number | null;
            externalRefs: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            id: string;
            milestoneId: string | null;
            name: string;
            projectId: string;
            sortOrder: number;
            /** @enum {string} */
            status: "not-started" | "in-progress" | "done";
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        TasksUpdateRequest: {
            actualFinish?: string | null;
            description?: string | null;
            effortDays?: number | null;
            externalRefs?: {
                key: string;
                note: string | null;
                system: string;
                url: string | null;
            }[];
            milestoneId?: string | null;
            name?: string;
            projectId?: string;
            reason?: string;
            /** @enum {string} */
            status?: "not-started" | "in-progress" | "done";
        };
        TrashDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
            /** @constant */
            permanent: true;
        };
        TrashGetData: {
            archived: boolean;
            deletedAt: string;
            elsewhere: {
                dependencies: number;
                dependencyProjects: string[];
                windowsChanged: number;
                windowsDeleted: number;
                windowsDeletedNames: string[];
            };
            holds: {
                attachments: number;
                deadlines: number;
                dependencies: number;
                milestones: number;
                people: number;
                tasks: number;
                waits: number;
            };
            id: string;
            key: string | null;
            /** @enum {string} */
            kind: "project" | "person";
            name: string;
            version: number;
        };
        UsersPreferencesGetData: {
            preferences: {
                [key: string]: unknown;
            };
        };
        UsersPreferencesUpdateData: {
            preferences: {
                [key: string]: unknown;
            };
        };
        UsersPreferencesUpdateRequest: {
            preferences: {
                [key: string]: unknown;
            };
        };
        WaitsCreateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            days: number;
            description: string | null;
            /** @description The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored. */
            endDate: string;
            /** @description The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated. */
            firstDay: string;
            id: string;
            name: string;
            projectId: string;
            startDate: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        WaitsCreateRequest: {
            days: number;
            description?: string | null;
            name: string;
            reason?: string;
            startDate: string;
        };
        WaitsDeleteData: {
            /** @constant */
            deleted: true;
            id: string;
        };
        WaitsGetData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            days: number;
            description: string | null;
            /** @description The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored. */
            endDate: string;
            /** @description The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated. */
            firstDay: string;
            id: string;
            name: string;
            projectId: string;
            startDate: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        WaitsListData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            days: number;
            description: string | null;
            /** @description The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored. */
            endDate: string;
            /** @description The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated. */
            firstDay: string;
            id: string;
            name: string;
            projectId: string;
            startDate: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        WaitsQueryData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            days: number;
            description: string | null;
            /** @description The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored. */
            endDate: string;
            /** @description The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated. */
            firstDay: string;
            id: string;
            name: string;
            projectId: string;
            startDate: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        }[];
        WaitsUpdateData: {
            /** Format: date-time */
            createdAt: string;
            createdBy: string | "usr_system" | "usr_owner";
            days: number;
            description: string | null;
            /** @description The last working day the wait covers (`days` working days from firstDay, Monday to Friday, holidays skipped). Calculated, never stored. */
            endDate: string;
            /** @description The first working day the wait covers: startDate, or the next working day when startDate is a weekend day or a holiday. Calculated. */
            firstDay: string;
            id: string;
            name: string;
            projectId: string;
            startDate: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: string | "usr_system" | "usr_owner";
            version: number;
        };
        WaitsUpdateRequest: {
            days?: number;
            description?: string | null;
            name?: string;
            projectId?: string;
            reason?: string;
            startDate?: string;
        };
    };
    responses: {
        /** @description Bad request */
        Problem400: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Authentication required */
        Problem401: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Forbidden */
        Problem403: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Not found */
        Problem404: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Method not allowed */
        Problem405: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Not acceptable */
        Problem406: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Conflict */
        Problem409: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Payload too large */
        Problem413: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description URI too long */
        Problem414: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Unsupported media type */
        Problem415: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Validation failed */
        Problem422: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Precondition required */
        Problem428: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Too many requests */
        Problem429: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Internal error */
        Problem500: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Service unavailable */
        Problem503: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Took too long */
        Problem504: {
            headers: {
                "X-Request-Id": components["headers"]["X-Request-Id"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
    };
    parameters: {
        /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
        AsOf: string;
        /** @description Read as `internal` or `presentation` (redacted). */
        Audience: "internal" | "presentation";
        /** @description Omit empty members and truncate Markdown (API-058). */
        Compact: boolean;
        /** @description Opaque cursor from `page.nextCursor` (API-051). */
        Cursor: string;
        /** @description Comma list of related members to embed (API-056). */
        Expand: string;
        /** @description Comma list of top-level members to return (API-055). */
        Fields: string;
        /** @description A client-chosen key making a retried write safe (API-047). */
        IdempotencyKey: string;
        /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
        IfMatch: string;
        /** @description Page size, 1-200, default 50 (API-051). */
        Limit: number;
        /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
        Sort: string;
        /** @description A client request id, echoed on the response (API-013). */
        XRequestId: string;
    };
    requestBodies: never;
    headers: {
        /** @description The version of the returned entity as a quoted integer (API-040). */
        ETag: string;
        /** @description `true` when the response is a replay of the first answer to this key (API-047). */
        "Idempotent-Replayed": string;
        /** @description The URL of the created resource. */
        Location: string;
        /** @description Seconds to wait before retrying (API-081). */
        "Retry-After": number;
        /** @description The API version, `1.<minor>` (API-120). */
        "X-API-Version": string;
        /** @description Requests allowed in a window of 60 seconds for the limit that applied: the rate class of the operation for a known caller, the limit of the address otherwise (API-081). */
        "X-RateLimit-Limit": number;
        /** @description Requests left in the current window of that limit (API-081). */
        "X-RateLimit-Remaining": number;
        /** @description The time at which that window has refilled, in seconds since the epoch, UTC (API-081). */
        "X-RateLimit-Reset": number;
        /** @description The request id, client-supplied or generated (API-013). */
        "X-Request-Id": string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    "assignments.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                hasAllocation?: boolean;
                personId?: string;
                projectId?: string;
                role?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AssignmentsQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                assignmentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AssignmentsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                assignmentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AssignmentsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                assignmentId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AssignmentsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AssignmentsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "attachments.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                attachmentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AttachmentsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "attachments.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                attachmentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AttachmentsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "attachments.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                attachmentId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AttachmentsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AttachmentsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "audit.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                action?: "create" | "update" | "delete" | "restore";
                actorId?: string;
                at?: string;
                "at.gt"?: string;
                "at.gte"?: string;
                "at.lt"?: string;
                "at.lte"?: string;
                changeSetId?: string;
                channel?: "ui" | "api" | "mcp" | "migration" | "system";
                entityId?: string;
                entityType?: string;
                excludeChannel?: "ui" | "api" | "mcp" | "migration" | "system";
                hasReason?: boolean;
                includeCascade?: boolean;
                projectId?: string;
                proposalId?: string;
                requestId?: string;
                tokenId?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AuditQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "audit.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                auditId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AuditGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "auth.login": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AuthLoginRequest"];
            };
        };
        responses: {
            /** @description No content */
            204: {
                headers: {
                    /** @description The session cookie (sign-in) or its removal (sign-out). */
                    "Set-Cookie"?: string;
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication required */
            401: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            /** @description Too many requests */
            429: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    "auth.logout": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AuthLogoutRequest"];
            };
        };
        responses: {
            /** @description No content */
            204: {
                headers: {
                    /** @description The session cookie (sign-in) or its removal (sign-out). */
                    "Set-Cookie"?: string;
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Problem401"];
            /** @description Forbidden */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "auth.session": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AuthSessionData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "changes.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                actorId?: string;
                at?: string;
                "at.gt"?: string;
                "at.gte"?: string;
                "at.lt"?: string;
                "at.lte"?: string;
                channel?: "ui" | "api" | "mcp" | "migration" | "system";
                projectId?: string;
                proposalId?: string;
                tokenId?: string;
                undoable?: boolean;
                /** @description Comma list of related members to embed (API-056). */
                expand?: components["parameters"]["Expand"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ChangesListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "changes.apply": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ChangesApplyRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ChangesApplyData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            /** @description Forbidden */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "changes.feed": {
        parameters: {
            query?: {
                after?: string;
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                detail?: "fields" | "diff" | "none";
                entityType?: string;
                externalSystem?: string;
                includeOwn?: "true" | "false";
                limit?: string;
                projectId?: string;
                since?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ChangesFeedData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "changes.preview": {
        parameters: {
            query?: {
                expand?: "load";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ChangesPreviewRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ChangesPreviewData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "changes.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                expand?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                changeSetId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ChangesGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "changes.redo": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                changeSetId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ChangesRedoRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ChangesRedoData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "changes.undo": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                changeSetId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ChangesUndoRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ChangesUndoData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                eventId?: string;
                milestoneId?: string;
                needBy?: string;
                "needBy.gt"?: string;
                "needBy.gte"?: string;
                "needBy.lt"?: string;
                "needBy.lte"?: string;
                ownerId?: string;
                projectId?: string;
                status?: "open" | "resolved" | "conflict" | "superseded";
                targetProjectId?: string;
                type?: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["DependenciesQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                dependencyId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["DependenciesGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                dependencyId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["DependenciesDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                dependencyId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["DependenciesUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["DependenciesUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.resolve": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                dependencyId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["DependenciesResolveRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["DependenciesResolveData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "events.list": {
        parameters: {
            query?: {
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                finish?: string;
                "finish.gt"?: string;
                "finish.gte"?: string;
                "finish.lt"?: string;
                "finish.lte"?: string;
                kind?: string;
                projectId?: string;
                scope?: string;
                start?: string;
                "start.gt"?: string;
                "start.gte"?: string;
                "start.lt"?: string;
                "start.lte"?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["EventsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "events.create": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EventsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["EventsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "events.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                eventId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["EventsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            429: components["responses"]["Problem429"];
        };
    };
    "events.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                eventId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["EventsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "events.update": {
        parameters: {
            query?: never;
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                eventId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["EventsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["EventsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "externalRefs.apply": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExternalRefsApplyRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ExternalRefsApplyData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.list": {
        parameters: {
            query?: {
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                archived?: boolean;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["GoalsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.create": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GoalsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.reorder": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalsReorderRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GoalsReorderData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                goalId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["GoalsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                goalId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GoalsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "goals.update": {
        parameters: {
            query?: never;
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                goalId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["GoalsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GoalsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "groups.list": {
        parameters: {
            query?: {
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                archived?: boolean;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["GroupsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "groups.create": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GroupsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GroupsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "groups.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                groupId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["GroupsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            429: components["responses"]["Problem429"];
        };
    };
    "groups.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                groupId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GroupsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "groups.update": {
        parameters: {
            query?: never;
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                groupId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["GroupsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["GroupsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "guide.get": {
        parameters: {
            query?: {
                section?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["GuideGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "system.live": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SystemLiveData"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "lookup.externalRef": {
        parameters: {
            query?: {
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                includeDeleted?: boolean;
                key?: string;
                system?: string;
                types?: "project" | "milestone" | "task";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["LookupExternalRefData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "lookup.reference": {
        parameters: {
            query?: {
                eventsFrom?: string;
                eventsTo?: string;
                kinds?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["LookupReferenceData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                date?: string;
                "date.gt"?: string;
                "date.gte"?: string;
                "date.lt"?: string;
                "date.lte"?: string;
                deadlineType?: "hard" | "soft";
                externalRef?: string;
                externalSystem?: string;
                hasExternalRef?: boolean;
                kind?: "milestone" | "deadline";
                number?: number;
                "number.gt"?: number;
                "number.gte"?: number;
                "number.lt"?: number;
                "number.lte"?: number;
                projectId?: string;
                status?: "upcoming" | "done";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["MilestonesQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                milestoneId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["MilestonesGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.delete": {
        parameters: {
            query?: {
                detach?: "true" | "false";
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                milestoneId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["MilestonesDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                milestoneId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["MilestonesUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["MilestonesUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.setStatus": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                milestoneId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MilestonesSetStatusRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["MilestonesSetStatusData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.list": {
        parameters: {
            query?: {
                include?: "counts";
                includeDeleted?: "true" | "false";
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                active?: boolean;
                kind?: "team" | "stakeholder" | "consultant" | "placeholder" | "project-manager";
                team?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PeopleListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.create": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PeopleCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.reorder": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PeopleReorderRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleReorderData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.get": {
        parameters: {
            query?: {
                includeDeleted?: "true" | "false";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PeopleGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.update": {
        parameters: {
            query?: {
                include?: "loadImpact";
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["PeopleUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "people.capacity.list": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PeopleCapacityListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.capacity.replace": {
        parameters: {
            query?: {
                include?: "loadImpact";
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PeopleCapacityReplaceRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleCapacityReplaceData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.capacity.set": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                from: string;
                personId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PeopleCapacitySetRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleCapacitySetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.capacity.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                from: string;
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleCapacityDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "people.restore": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["PeopleRestoreRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["PeopleRestoreData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.dependencyTracker": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
                goal?: string;
                person?: string;
                projectId?: string;
                state?: string;
                type?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanDependencyTrackerData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.events": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                from?: string;
                goal?: string;
                group?: string;
                lifecycle?: string;
                person?: string;
                q?: string;
                to?: string;
                types?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanEventsData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.goals": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
                group?: string;
                lifecycle?: string;
                person?: string;
                q?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanGoalsData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.health": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                check?: string;
                compact?: "true" | "false";
                from?: string;
                itemsPerCheck?: string;
                projectId?: string;
                to?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanHealthData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.load": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                detail?: "cells" | "matrix";
                fields?: string;
                from?: string;
                goal?: string;
                group?: string;
                kinds?: string;
                lifecycle?: string;
                person?: string;
                q?: string;
                to?: string;
                variant?: "low" | "mid" | "high";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanLoadData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.person": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
                from?: string;
                include?: string;
                to?: string;
                variant?: "low" | "mid" | "high";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                personId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanPersonData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.projects": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
                from?: string;
                goal?: string;
                group?: string;
                lifecycle?: string;
                person?: string;
                q?: string;
                to?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanProjectsData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.project": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanProjectData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.finishBy": {
        parameters: {
            query: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                date: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanFinishByData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.quarters": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                from?: string;
                goal?: string;
                group?: string;
                lifecycle?: string;
                person?: string;
                q?: string;
                to?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanQuartersData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.roadmap": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                detailProjects?: string;
                fields?: string;
                from?: string;
                goal?: string;
                group?: string;
                include?: string;
                lifecycle?: string;
                person?: string;
                projectId?: string;
                q?: string;
                to?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanRoadmapData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.scheduleNotes": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                code?: string;
                compact?: "true" | "false";
                cursor?: string;
                goal?: string;
                group?: string;
                limit?: string;
                person?: string;
                projectId?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanScheduleNotesData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.sizing": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanSizingData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "plan.summary": {
        parameters: {
            query?: {
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                compact?: "true" | "false";
                fields?: string;
                from?: string;
                to?: string;
                variant?: "low" | "mid" | "high";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["PlanSummaryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page?: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.list": {
        parameters: {
            query?: {
                archived?: "exclude" | "include" | "only";
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                includeDeleted?: "true" | "false";
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                externalRef?: string;
                externalSystem?: string;
                goalId?: string;
                groupId?: string;
                hasExternalRef?: boolean;
                health?: "on-track" | "at-risk" | "off-track";
                inPlan?: boolean;
                lifecycle?: "proposed" | "active" | "paused" | "complete" | "deferred" | "cancelled";
                personId?: string;
                rank?: number;
                "rank.gt"?: number;
                "rank.gte"?: number;
                "rank.lt"?: number;
                "rank.lte"?: number;
                tag?: string;
                type?: "work" | "event";
                visibility?: "normal" | "restricted";
                /** @description Comma list of related members to embed (API-056). */
                expand?: components["parameters"]["Expand"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ProjectsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "projects.get": {
        parameters: {
            query?: {
                archived?: "exclude" | "include";
                /** @description Evaluate relative to this plan date, `YYYY-MM-DD` (API-084). */
                asOf?: components["parameters"]["AsOf"];
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                expand?: string;
                includeDeleted?: "true" | "false";
                taskStatus?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["ProjectsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            /** @description Permanent redirect */
            308: {
                headers: {
                    /** @description The canonical URL of the resource. */
                    Location?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "projects.activate": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsActivateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsActivateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.archive": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsArchiveRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsArchiveData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                hasAllocation?: boolean;
                personId?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AssignmentsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.upsert": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AssignmentsUpsertRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AssignmentsUpsertData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "assignments.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AssignmentsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AssignmentsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "attachments.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                kind?: "link" | "jira" | "sharepoint" | "wiki";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["AttachmentsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "attachments.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AttachmentsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["AttachmentsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "projects.cancel": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsCancelRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsCancelData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.complete": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsCompleteRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsCompleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.defer": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsDeferRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsDeferData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                milestoneId?: string;
                needBy?: string;
                "needBy.gt"?: string;
                "needBy.gte"?: string;
                "needBy.lt"?: string;
                "needBy.lte"?: string;
                ownerId?: string;
                status?: "open" | "resolved" | "conflict" | "superseded";
                type?: "project" | "decision" | "stakeholder" | "vendor" | "staffing" | "event" | "blocker" | "task";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["DependenciesListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "dependencies.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DependenciesCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["DependenciesCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                date?: string;
                "date.gt"?: string;
                "date.gte"?: string;
                "date.lt"?: string;
                "date.lte"?: string;
                deadlineType?: "hard" | "soft";
                kind?: "milestone" | "deadline";
                status?: "upcoming" | "done";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["MilestonesListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "milestones.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MilestonesCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["MilestonesCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "projects.pause": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsPauseRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsPauseData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.renameKey": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectsRenameKeyRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsRenameKeyData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.reopen": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsReopenRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsReopenData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.restore": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsRestoreRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsRestoreData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "projects.resume": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsResumeRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsResumeData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                milestoneId?: string;
                status?: "not-started" | "in-progress" | "done";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["TasksListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TasksCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TasksCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.reorder": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TasksReorderRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TasksReorderData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "projects.unarchive": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectsUnarchiveRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["ProjectsUnarchiveData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.list": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                startDate?: string;
                "startDate.gt"?: string;
                "startDate.gte"?: string;
                "startDate.lt"?: string;
                "startDate.lte"?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["WaitsListData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.create": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                projectRef: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WaitsCreateRequest"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    Location: components["headers"]["Location"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["WaitsCreateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "system.ready": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SystemReadyData"];
                };
            };
            429: components["responses"]["Problem429"];
            /** @description Service unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SystemReadyFailure"];
                };
            };
        };
    };
    "search.query": {
        parameters: {
            query: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                kinds?: string;
                limit?: string;
                q: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["SearchQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "settings.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["SettingsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            429: components["responses"]["Problem429"];
        };
    };
    "settings.update": {
        parameters: {
            query?: never;
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SettingsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["SettingsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "system.backupStatus": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["SystemBackupStatusData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            429: components["responses"]["Problem429"];
        };
    };
    "system.status": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["SystemStatusData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                externalRef?: string;
                externalSystem?: string;
                hasExternalRef?: boolean;
                milestoneId?: string;
                milestoneNumber?: number;
                "milestoneNumber.gt"?: number;
                "milestoneNumber.gte"?: number;
                "milestoneNumber.lt"?: number;
                "milestoneNumber.lte"?: number;
                projectId?: string;
                status?: "not-started" | "in-progress" | "done";
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["TasksQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["TasksGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TasksDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["TasksUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TasksUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "tasks.setStatus": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TasksSetStatusRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TasksSetStatusData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "trash.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                recordId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["TrashGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            409: components["responses"]["Problem409"];
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
    "trash.delete": {
        parameters: {
            query?: never;
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                recordId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["TrashDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "users.preferences.get": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["UsersPreferencesGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            429: components["responses"]["Problem429"];
        };
    };
    "users.preferences.update": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UsersPreferencesUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["UsersPreferencesUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            409: components["responses"]["Problem409"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "system.version": {
        parameters: {
            query?: never;
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["SystemVersionData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.query": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
                /** @description Page size, 1-200, default 50 (API-051). */
                limit?: components["parameters"]["Limit"];
                /** @description Opaque cursor from `page.nextCursor` (API-051). */
                cursor?: components["parameters"]["Cursor"];
                /** @description Comma list of sortable fields, a leading `-` for descending (API-052). */
                sort?: components["parameters"]["Sort"];
                /** @description Comma list of top-level members to return (API-055). */
                fields?: components["parameters"]["Fields"];
                /** @description Omit empty members and truncate Markdown (API-058). */
                compact?: components["parameters"]["Compact"];
                count?: boolean;
                q?: string;
                projectId?: string;
                startDate?: string;
                "startDate.gt"?: string;
                "startDate.gte"?: string;
                "startDate.lt"?: string;
                "startDate.lte"?: string;
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["WaitsQueryData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        page: {
                            hasMore: boolean;
                            limit: number;
                            nextCursor: string | null;
                            total?: number;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.get": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header?: {
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                waitId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        data: components["schemas"]["WaitsGetData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            /** @description Not found */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.delete": {
        parameters: {
            query?: {
                reason?: string;
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                waitId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["WaitsDeleteData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            422: components["responses"]["Problem422"];
            428: components["responses"]["Problem428"];
            429: components["responses"]["Problem429"];
        };
    };
    "waits.update": {
        parameters: {
            query?: {
                /** @description Read as `internal` or `presentation` (redacted). */
                audience?: components["parameters"]["Audience"];
            };
            header: {
                /** @description The version of the entity being changed, as the quoted integer of its `ETag` (API-043). */
                "If-Match": components["parameters"]["IfMatch"];
                /** @description A client-chosen key making a retried write safe (API-047). */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
                /** @description A client request id, echoed on the response (API-013). */
                "X-Request-Id"?: components["parameters"]["XRequestId"];
            };
            path: {
                waitId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["WaitsUpdateRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    ETag: components["headers"]["ETag"];
                    "Idempotent-Replayed": components["headers"]["Idempotent-Replayed"];
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        changeSetId: string | null;
                        data: components["schemas"]["WaitsUpdateData"];
                        meta?: {
                            [key: string]: unknown;
                        };
                        warnings: {
                            [key: string]: unknown;
                        }[];
                    };
                };
            };
            401: components["responses"]["Problem401"];
            403: components["responses"]["Problem403"];
            404: components["responses"]["Problem404"];
            /** @description Conflict */
            409: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Validation failed */
            422: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition required */
            428: {
                headers: {
                    "X-Request-Id": components["headers"]["X-Request-Id"];
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            429: components["responses"]["Problem429"];
        };
    };
}
