# Migration audit — 31 December 2026

**Remediation update — 1 January 2027:** database fixes are applied and verified;
the web changes have passed their production build. Nine earlier requests now
have an admin review path. The uncertain prices, finance exceptions and photo
provenance were deferred at the user's request. The web changes still need to be
released to the hosted app. See
[the resolution report](Migration_Audit_Resolution_2027-01-01.md) for each finding's
current status. The audit below records the findings before remediation.

**Verdict: core migration data reconciles, but the application and pending-work handoff are not fully cleared for go-live.** Two high-priority defects were confirmed. No production database records or Drive files were changed during this audit.

Database audit completed: 31 December 2026 at 23:29:08 (Asia/Colombo).
Drive audit completed: 31 December 2026 at 23:27:18 (Asia/Colombo).

## Priority findings

### F01 — High: My Properties and personal dashboard filter historical names instead of the linked account

Area: Application ownership.

Jeyandran owns 2,133 imported properties, including 437 Active; personal dashboard returns zero.

Recommended action: Use account IDs for ownership and activity filters; retain historical names as provenance.

### F02 — High: A Republish request is pending with no queue/approval path

Area: Migration workflow.

C7-7955 has an empty platform selection; My Requests shows pending but Admin Approvals has no corresponding queue row.

Recommended action: Obtain/restore the requested platforms, then route the existing request without creating a duplicate.

### F03 — Medium: Buy and Rent Wanted are missing from form options and application constants

Area: Application compatibility.

16 imported records are all Obsolete; values survive in the database, but normal edit validation rejects them and some labels imply For sale.

Recommended action: Support these historical values explicitly or provide a read-only historical path; do not rewrite them as Sell.

### F04 — Medium / review: Unresolved Lost/Drop events were imported as superseded

Area: Legacy pending work.

Five events have no current removal task or queue row. No evidence was established that they were completed.

Recommended action: Review publication/completion evidence; route only real remaining removal work and resolve history with an explicit reason.

### F05 — Medium / review: Unfinished Boost Request events have no operational completion path

Area: Legacy pending work.

Three unfinished requests remain in history; the new UI has no Boost completion action.

Recommended action: Hand off or explicitly close these legacy tasks after review; retain the original history.

### F06 — Medium: Single-folder photo lookup does not handle duplicate reference folders

Area: Shared Drive / pre-existing.

13 references have duplicate folders. C7-8660 has a distinct image outside the currently selected folder.

Recommended action: Read and reconcile all matching folders using a deterministic rule; do not delete or move shared legacy files.

### F07 — Review: Retired test-property media associations remain in reference-based folders

Area: Photo provenance.

All 276 archived associations are still listed in the shared folders. Two images were created after their corresponding test listing; this does not prove they are wrong.

Recommended action: Review the 32 conflicting-reference galleries against authoritative property details; exclude only verified test media in the new application.

### F08 — Known source issue: Some legacy values have no safe typed representation

Area: Source quality.

166 conversion notes, including 32 prices stored as hash characters; full raw values were retained.

Recommended action: Review the workbook list and correct values from business evidence; never guess missing prices.

### F09 — Known source issue: Legacy anomalies were deliberately retained

Area: Finance.

One LKR 100 overpayment and historical agent over-allocation entries remain as recorded in the authoritative source.

Recommended action: Have finance review the source exceptions; no silent changes to amounts or allocations.

### F10 — Go-live review: A test-named staff account is active

Area: Accounts / preserved.

The existing active Test User account was retained under the instruction to keep current staff.

Recommended action: Account owner should confirm whether this account belongs in production; no account was disabled during this audit.

### F11 — Medium / code review: Review and completion functions do not recheck current property eligibility

Area: Ikman / pre-existing.

Installed functions do not read properties or check do_not_publish. There are currently zero live Ikman requests; no write-based reproduction was performed.

Recommended action: Revalidate current listing status and Do Not Publish at review/completion; test in isolation before enabling new work.

## Verified migration results

| Area | Verified result |
| --- | ---: |
| Properties | 11,358 |
| Apartment complexes | 177 |
| Property events | 16,272 |
| Invoices | 552 |
| Invoiced | LKR 91,089,988.14 |
| Received | LKR 85,567,279.84 |
| Approved pending social work | 86 |
| Publish requests awaiting approval | 9 |
| Pending Data Change requests | 3 |
| Completed legacy social history | 2,800 |
| Current staff profiles preserved | 9 |
| Auth users preserved | 10 |
| Auth tables matching backup | 27 |
| Untouched application tables matching before-state | 19 |
| Disabled triggers / unvalidated constraints / broken staff Auth links | 0 / 0 / 0 |

The personal dashboard discrepancy is a real application failure: Jeyandran's live RPC total is **0**, while ownership by account ID is **2,133**. My Requests uses requester IDs and still returns seven active requests for that account. Staff contact resolution uses the creator ID, so this finding does not mean its staff phone mapping failed. Original actor names can also hide activity from name-based personal feeds.

The blocked Republish request is **C7-7955**. Three Data Change requests without queue entries are expected until their Data Change workflow is completed; they are not the same problem. The five Lost/Drop events require evidence review: C7-8945, C7-0072, C7-10085, C7-10091 and C7-10492. Do not fabricate platform selections, completion dates or approval evidence.

The database next-reference logic uses the current maximum; the audited next sequence is **11361**. All property reference/sequence checks passed. Shared source fields, raw property data, invoice details, dates, receipts, allocation values and targets reconcile with the saved authoritative inputs. The independent raw finance workbook coverage passed.

## Drive audit and limits

The configured web database matches the migrated project and the photo root matches the legacy application's root. The audit listed **5,993 direct child folders**. **5,979 properties** have an exact reference folder; **5,379** have no such folder. Absence of a folder does not establish missing migration data: these are the existing shared legacy folders, including historical listings that may never have had images.

All 32 conflicting-reference folders and all duplicate-reference folders were inspected at file-metadata level. Of 13 duplicated references, 1 had an image with a distinct checksum outside the app's currently selected folder. This selection is not deterministic in the current single-folder lookup. No image content was visually matched to property identity, and no exhaustive file-by-file scan of all 11,358 listings was performed. No deletion, move or file-content change was made.

The Finance folder exists, is not trashed, and the configured service account can list it and add files. Voucher upload routes passed 62 synthetic checks; the live permission/schema checks passed. A real financial document was not uploaded as an audit test. The earlier user decision accepting inherited Finance-folder access was retained.

## Validation performed

- PASS: Fresh committed migration verification — 15 groups, source hashes, staff, raw values, archive and untouched tables.
- PASS: Auth versus full pre-migration dump — All 27 Auth table counts and records matched, including 10 users.
- PASS: Extended finance fields — All invoice fields, payment dates/references and targets match the plan.
- PASS: Independent raw finance source coverage — All billed workbook rows and invoice/payment cells by year.
- PASS: finance-agent-share.live.ts — Read-only production check; no synthetic records created.
- PASS: dashboard-platform-queue.live.ts — Read-only production check; no synthetic records created.
- PASS: dashboard-property-breakdown.live.ts — Read-only production check; no synthetic records created.
- PASS: property-assignment.live.ts — Read-only production check; no synthetic records created.
- PASS: direct-lost-queue.live.ts — Read-only production check; no synthetic records created.
- PASS: ikman-process.audit-live.ts — Read-only production check; no synthetic records created.
- PASS: agent-directory.live.ts — Read-only production check; no synthetic records created.
- PASS: payment-vouchers.live.ts — Read-only production check; no synthetic records created.
- PASS: voucher-documents.live.ts — Read-only production check; no synthetic records created.
- PASS: agent-sales.live.ts — Read-only production check; no synthetic records created.
- PASS: Finance Excel export — 57 mocked-service checks.
- PASS: Voucher document routes — 62 mocked-service checks; no live upload.
- PASS: Company sales periods — YTD default and Sri Lanka year rollover.
- PASS: Voucher PDF generation — Synthetic standard and long-note A4 PDFs.
- PASS: Root and web TypeScript — Both projects checked without emitting JavaScript.

The fresh migration verification re-read every legacy source table and the live finance version; both matched the cutover inputs at that verification time. These are point-in-time checks. No source write freeze was imposed, and subsequent legacy business edits require a new delta review rather than reapplying this cutover.

## Recovery and evidence

The original target dump hash still matches; its size is **5,175,164 bytes**. Before-state archive hashes match the complete pre-migration application snapshot. Private recovery records remain inaccessible to application roles. The backup excludes external Drive/Storage file contents, PostgreSQL roles and ownership/ACL recovery. The earlier isolated restore did not exercise real Auth sign-in or PostGIS; the current live read audit additionally compared all Auth rows privately against the dump without exposing credentials.

Run ID: 6b70b99d-ec4a-4940-b7ce-5c00a73cf634.

- Core audit evidence: data/clean/migration-audits/2026-12-31T17-58-45-948Z-ef9f82e5-8371-41f3-8674-ea8dd2cb68ce/audit.json
- Drive evidence: data/clean/migration-media-audits/2026-12-31T17-56-24-753Z-2bb076ed-432d-4035-b610-972f2ef61d5b/media-audit.json
- Committed plan and migration verification: data/clean/cutover-execution/2026-12-31T17-27-02-853Z-adf968fb-c15d-4b07-878f-e74976a5c18c/
- Detailed issue lists and property references: [Migration_Audit_Findings_2026-12-31.xlsx](Migration_Audit_Findings_2026-12-31.xlsx)

Interactive hosted browser login, visual photo identity review, live mutation workflows, external email/telephony, and a full hosted deployment review were not performed. No production correction or deployment was made. An absence of corruption in imported data is not proof that all product flows are complete; resolve the two high-priority findings and review the remaining handoff/media issues before declaring full readiness.
