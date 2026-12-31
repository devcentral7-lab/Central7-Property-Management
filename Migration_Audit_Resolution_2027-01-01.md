# Migration audit resolution — 1 January 2027

The database remediation is **committed and independently verified**. The web
changes are implemented and tested locally; they have **not been deployed to the
hosted application**. Property values, apartment complexes, finance amounts,
payments, allocations and shared Drive files were preserved. The legacy database
was not modified.

At the user's request, uncertain prices, finance exceptions and photo provenance
are deferred. No guessed replacement values, finance adjustments, photo moves or
photo deletions were made.

## Finding status

| Finding | Current status | Result |
| --- | --- | --- |
| F01 — ownership/name mismatch | Database fixed; web changes ready | Dashboard ownership and activity use account IDs, with a name fallback only for unlinked records. My Properties and its Excel export use the same rule. Live checks return 2,133 owned properties and 437 active properties for Jeyandran. Historical names are retained. |
| F02 — C7-7955 stuck Republish | Review path restored; admin decision pending | The original event/task is retained and is now in Work Review. An admin can confirm platforms and send that same request to approval. No platform selection or approval was fabricated. |
| F03 — historical opportunity types | Database fixed; web changes ready | Buy and Rent Wanted are supported by the form settings and application types. Labels distinguish wanted properties from sale/rental listings. |
| F04 — five Lost/Drop requests | Restored for explicit review | All five requests now have pending review records and pending owner tasks. An admin can route confirmed removal work or close an outdated request with an explanation. Removal routing is blocked while the property is Active. |
| F05 — three unfinished boosts | Completion/review path restored | The original boost requests now appear in Work Review and My Requests. An admin can confirm actual completion or close outdated work. Dropped or unpublished listings cannot be boosted. |
| F06 — duplicate photo folders | Web fix verified against live Drive metadata | Reads include all matching folders in a stable order. Files are deduplicated by ID and identical image content. Uploads use a stable folder; download membership checks accept every matching folder. All six distinct C7-8660 images are visible through the corrected reader; identical C7-10734 copies reduce to five images. |
| F07 — test-photo provenance | **Deferred by user** | Existing files and visibility are unchanged. No files were labelled as test images without evidence. The visibility infrastructure has no exclusions populated. |
| F08 — uncertain source values | **Deferred by user** | Original values and the 166 conversion notes are retained, including 32 unknown prices. |
| F09 — finance anomalies | **Deferred by user** | Source overpayments and historical allocations are unchanged. No correction was inferred. |
| F10 — active test profile | Fixed in the new database | The exact Test User profile is inactive. All other profile fields/accounts remain unchanged, apart from its normal update timestamp. Auth users and credentials were not edited. |
| F11 — stale Ikman eligibility | Fixed in the new database | A database trigger rechecks property identity, Active status and Do Not Publish on owner approval, admin approval and completion, including direct updates. Row locks prevent racing a property change. Conflicting owner names cannot override an assigned owner ID. |

## Pending work after the web release

Admins can open **Work Review** in the property-management navigation. This is a
working review queue, with separate pending and history views. Each decision
requires a recorded explanation, checks current property state and executes
transactionally. A repeated submission cannot duplicate work.

The nine restored reviews are:

| Property | Request |
| --- | --- |
| C7-7955 | Republish — confirm platforms |
| C7-8945 | Lost — confirm remaining removal work |
| C7-0072 | Lost — confirm remaining removal work |
| C7-10085 | Drop — reconcile with current Active status |
| C7-10091 | Drop — reconcile with current Active status |
| C7-10492 | Drop — reconcile with current Active status |
| C7-10850 | Boost — currently Drop; review before closing |
| C7-9764 | Boost — confirm completion or close with evidence |
| C7-10820 | Boost — confirm completion or close with evidence |

Selecting confirmed platforms on C7-7955 creates an unapproved queue entry tied
to the existing request. Normal admin approval remains required. Confirmed
Lost/Drop/Closed removal work uses the existing automatic routing to the social
queue. Closing outdated work records a superseded request, not a false claim
that platforms were updated. Boost completion is recorded only through an
explicit admin decision and retains the original event.

No review has been auto-completed. Missing business instructions are visible
pending work rather than silently discarded history.

## Verification

- **27 local database checks passed** using the actual remediation migrations
  and restored database. They cover account-based ownership, review routing,
  permissions, retry safety, invalid inputs, stale approvals, Do Not Publish,
  social-manager completion and conflicting owner names. Workflow fixtures were
  rolled back.
- **22 isolated web checks passed** against the actual ownership helpers, photo
  adapter and review action, using mocked services. They cover pagination,
  multiple folders, image deduplication, file membership, exclusions, historical
  labels and server-side admin authorization.
- **21 live read-only database checks passed**, including the unchanged property
  and invoice fields, finance totals, the corrected dashboard, review records,
  test-profile denial, publication guard and enabled triggers.
- **Live read-only photo checks passed** for C7-8660 and C7-10734, including file
  membership and photo-proxy reference resolution. No file content was changed
  or downloaded.
- Root and web TypeScript checks passed. Targeted ESLint checks passed. The
  optimized production web build passed, including the new Work Review route.
- Existing apartment creation/edit, property agent identity, PDF and export
  regressions passed with synthetic services.

The database still contains 11,358 properties, 177 complexes, 16,272 events and
552 invoices. Finance totals remain LKR 91,089,988.14 invoiced and
LKR 85,567,279.84 received. Existing pending publication work remains 86 approved
social tasks and nine requests awaiting approval; the nine review records are
additional recovered work, not silently approved publication tasks.

## Recovery and execution evidence

A fresh logical backup was created before remediation:

`data/clean/target-recovery-backups/2026-12-31T18-12-45-090Z-abe1e6a9-4deb-41ea-a2b4-938f247dcbd1/`.

Backup size: **14,265,483 bytes**. SHA-256:
`2514a12f8d6c69d25659a8d84f7c01a18cf7682028a52422ef1e4fd551a89a3f`.

This directory also contains the local test proof, committed remediation result,
live verification and live photo verification. Application before-state evidence
is retained privately in `legacy_migration.audit_fix_runs`. Property and finance
hashes were checked before committing the transaction.

Applied migrations:

- `0111_cutover_identity_and_eligibility.sql`
- `0112_legacy_work_review.sql`

Remediation fingerprint:
`4857f4f9c7c00e4812b9d48ac5292565132dfd8ac1ccc46fc23a0e1e8d27db20`.

The local review tests and the production application share the same SQL. Exact
remediation retries use the run ledger and do not recreate records. A future
business decision can legitimately change pending counts; do not reapply the
original migration or rewrite the source to force old counts to match.

The spreadsheet [Migration_Audit_Findings_2026-12-31.xlsx](Migration_Audit_Findings_2026-12-31.xlsx)
has updated resolution columns and a Resolution Status sheet. The earlier audit
remains available as historical evidence with a remediation notice at the top.
