# Ikman.lk republish

The administrator pastes expired listing references in **Ikman Republish → Import**, previews the matching listings and sends selected references to their assigned staff members. The assignee is the listing creator. Existing open requests are skipped; suppressed or previously completed references can be explicitly included for another cycle.

Staff find these requests at **My Requests → Ikman.lk**. The five choices are **Republish, Drop, Lost, Hold and Closed**, with an optional note. Drop, Lost, Hold and Closed record an Ikman-only decision: they do not change the listing's status or create social media removal work.

Republish goes to **Admin Approvals → Ikman.lk Republish** (and the combined All tab). Admins approve or decline the request. Approval makes the item appear in **Social Media Queue → Ikman.lk → Pending**. The Social Media Manager republishes the advert on Ikman.lk and presses **Mark republished**, moving it to **Done**. Admins and existing authorized queue operators can also complete this work. The portal does not automatically post to Ikman.lk.

Staff see pending review, approval, decline notes and completion in their Ikman.lk request history. Each decision, review and completion stores the actual actor and time. Review and completion are separate operations; owner approval alone cannot complete a request. Decisions and their audit events are committed together under a row lock, and stale/repeated submissions fail rather than silently succeeding.

The queue has **Social Media** and **Ikman.lk** category tabs, each with Pending and Done views. The Ikman tab supports property-reference search and returns 25 rows per page. Approval reads the same request record, so there is no copied task that can fall out of sync. Completion saves the actual operator separately from the admin approver and updates the requester's history. The Social Media Manager dashboard includes Ikman pending and completed totals.

The legacy `/app/ikman-decisions` URL redirects to the new My Requests tab. The old `/app/ikman-republish?tab=ready` link redirects to the Ikman tab of the social queue. My Requests and the approval tab return 25 rows per page; inactive Ikman admin tabs fetch counts instead of complete row lists. Social Media Managers keep access to their dashboard, social queue and profile only. The new queue RPC returns a limited listing summary without granting raw property, contact, request-import or admin-review access.

## Deployment

Apply `0091_ikman_admin_review_statuses.sql` first, committing its enum changes before applying `0092_ikman_request_approval_workflow.sql`. Deploy the corresponding application changes together with this schema update. The second migration removes the old direct staff-update policy and blocks completion before admin approval, so the old application should not keep serving these controls after migration.

Apply `0093_ikman_social_queue.sql` after 0092 to enable the role-checked queue projection, Social Media Manager completion and dashboard totals. It preserves the existing admin approval process, existing request records and regular social queue behavior.

Existing completed requests remain completed. Existing owner-approved requests await the new admin review; they are not automatically treated as admin-approved. Existing declines remain in history without inventing a Drop/Lost/Hold/Closed decision.

## Historical spreadsheet

`Ikman Republish.xlsx` is archived at **Ikman Republish → History → Spreadsheet History**. The import preserves every populated source row independently, including repeated references and decisions, blank decisions, invalid references and properties that are absent from the current database. The original three cell values, sheet name, row number, source checksums and import time are retained. The workbook does not provide event dates, so source rows are displayed in spreadsheet order without invented historical dates.

The supplied workbook contains 9,219 rows: 9,129 link to existing properties, 89 reference missing properties and one has an invalid reference. Fifteen decisions are blank. Historical staff names are retained even if no matching current profile exists. Links use exact reference matches first and then an unambiguous reference match ignoring leading zeroes; ambiguous matches are flagged rather than guessed.

Migration `0094_ikman_spreadsheet_history.sql` creates a separate, read-only admin archive. The historical import never creates active requests, approvals or social queue work and never updates property statuses or suppression decisions. New portal activity continues in **System History** through the normal workflow.

The import command is `npm run ikman:import-history -- --check-db` for a read-only preview and `npm run ikman:import-history -- --apply` for an atomic import. A repeat of the same source data verifies the stored source values and does not insert duplicates. A different workbook using an already imported filename is rejected for review. Browser responses are paginated to 25 rows and omit raw source cell payloads.

## Validation

`scripts/tests/ikman-workflow.integration.mjs` runs the real migrations against isolated PostgreSQL with synthetic records. It checks all five decisions, owner isolation, admin review, completion, old records, actor attribution, pagination and unchanged property/social queue data.

`scripts/tests/ikman-workflow.browser.mjs` renders the actual pages and controls against synthetic services, checking decision submission, review controls, status feedback, filtering, pagination, error handling and mobile layouts.

`scripts/tests/ikman-social-queue.integration.mjs` verifies approved-only queue access, separate approver/completer identities, permissions, pagination and dashboard totals with the real migrations. `scripts/tests/ikman-social-queue.browser.mjs` checks the actual two-tab queue, completion controls, done history, search and mobile layouts. `scripts/tests/ikman-workflow.live.ts` verifies schema and authenticated queue reads against the configured database without changing records.

`scripts/tests/ikman-history.integration.mjs` checks historical import fidelity, rollback, idempotency, matching and permissions. `scripts/tests/ikman-history.live.ts` verifies every saved source row against the actual workbook and checks paginated archive access without changing records.
