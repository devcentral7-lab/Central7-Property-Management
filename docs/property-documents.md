# Confidential property documents

The add-property form accepts documents separately from Photos & General Attachments.
Every queued file has one of eight categories: Deed, Survey Plan, Building Plan,
Certificate of Conformity (COC), Title Report, Valuation Report, Approved Plan, or
Other Legal / Confidential. Multiple files per category are supported.

Only active Admins and the property's creator (an active User) can manage/download
documents. Other staff, Social Media Managers, agents, inactive accounts and public
visitors have no access. Ownership uses profile IDs, without a display-name fallback.
Existing legacy properties without a creator ID require an Admin.

## Setup

Apply `supabase/migrations/0073_private_property_documents.sql` to the configured
Supabase database. The migration creates a private `property-documents` bucket,
document metadata, private audit events, ownership checks and storage policies.
Existing property records and Drive attachments remain unchanged. Broad pre-existing
storage policies cannot override the new bucket's restrictive read/write guards.

The server uses the existing Supabase URL, anon key and service role key configuration.
The service key stays on the server. No Google Drive setup is needed for these
documents. New properties require at least one supported property photo, so Drive
photo uploads must also be configured before a new listing can be added. Editing
an existing property does not require attaching another image.

## Uploading and retrieval

PDF, Word (`.doc`, `.docx`), Excel (`.xls`, `.xlsx`), JPEG, PNG, WebP and TIFF files
are accepted, with a 25 MB per-file limit, 20 queued files per batch and 100 current
documents/recent pending uploads per property. Browser checks reject invalid names,
sizes, extensions and file signatures. Server checks independently verify stored
size, MIME and signatures before publishing a document. Signature checks identify
file formats; they are not antivirus scanning or full document-content validation.

The property is saved once, then documents upload directly to private storage using
short-lived, path-specific tokens with overwrite disabled. Files are not sent in the
property form's Server Action request. A partial failure retains only unfinished
files and reuses both the saved property and document reservation on retry. The
property's other fields stay locked after the initial save to avoid creating a
second listing. Completed uploads are not repeated. Unused reservations expire
after two hours; attach the file again if an upload expires.

The create form requires an image in Photos & General Attachments. General files
and confidential documents do not satisfy this requirement. Save is disabled until
an image is attached. The create action independently validates the submitted
image's type, size and decoded metadata before writing any property. Images upload
before other attachments; completing the flow requires at least one successful
image upload. Retries keep using the saved listing, and a later document failure
does not require uploading a successful photo again.

Authorized users see Confidential Documents in the property details popup and any
standalone details view. They can add more files, download, or confirm removal.
Incomplete uploads appear without a download link and can be removed. Removal
blocks reads first, removes the blob, then records completion; a failed removal
offers Retry Removal. Metadata/audit events remain after blob removal.

Downloads use an authenticated application route. Every download checks current
profile/property access and records a private audit event before returning bytes.
Responses force an attachment download, disable caching and MIME sniffing, and
never expose a public/signed download URL. These files are not added to property
media, PDF exports, public/agent property cards, shared property links, or the
general property activity feed. Audit events stay in the restricted document tables.
The authenticated route streams bytes from storage instead of buffering a file in
the function. This follows the [Vercel streaming response guidance](https://vercel.com/docs/functions/limitations)
for serving files above its non-streamed response limit. Upload verification reads
only the file header after checking storage metadata, then cancels the read.

## Validation

Isolated tests use synthetic data and do not access live credentials:

```sh
node scripts/tests/property-documents.integration.mjs [path/to/pglite/dist/index.js]
node scripts/tests/property-documents.actions.mjs
node scripts/tests/property-documents.browser.mjs [path/to/playwright-core/index.mjs]
node scripts/tests/required-property-image.mjs
```

The browser suite requires Chromium; set `CRM_TEST_BROWSER` to its executable path
if needed. Tests cover access controls despite broad existing storage policies,
validation, retries, call ordering before service access, private downloads,
required photos on creation, edits without new photos, partial failures without duplicate listings, category
selection, existing-property uploads, removal, and mobile layout.

Explicit deployment checks (live credentials required):

```sh
npx tsx scripts/tests/property-documents.live.ts
npx tsx scripts/tests/property-documents.live.ts --storage-probe
```

The first command only reads schema/permissions. The second also uploads and removes
one unlinked synthetic PDF, checks storage metadata/bytes and anonymous/public denial,
and changes no property or document records. It prints verification results only.
