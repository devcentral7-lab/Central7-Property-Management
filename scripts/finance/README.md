# Voucher supporting documents

Apply migrations `0101_voucher_supporting_documents.sql` and
`0102_voucher_document_retry_snapshot.sql`, then from the repository root:

```powershell
npx tsx --tsconfig web/tsconfig.json scripts/finance/setup-drive.ts
npx tsx --tsconfig web/tsconfig.json scripts/finance/setup-drive.ts --apply
```

The setup script reuses the existing service-account credentials in `web/.env.local`
and the existing Shared Drive. It creates a managed **Finance** folder at the drive
root, preserves inherited Drive permissions, creates **Payment Vouchers**, and persists the folder
ID in `finance.drive_settings`. No new deployment environment variable is needed.
The owner approved inherited Shared Drive access on 31 December 2026. People
with inherited Drive access can access these files in Drive. Portal upload,
viewing and download access remains limited to active Admin profiles. Setup
never changes sharing permissions or requires Limited access. It verifies the
folder is writable and rejects broad direct sharing on the Finance folder.

To use a different Finance folder explicitly provided by an admin, add
`--folder <folder-id>` to both setup commands. The same storage checks apply.

Files are PDF/JPEG/PNG, maximum 10 MB and 10 active documents per voucher.
Transfers use 1 MB resumable chunks through authenticated server routes. OAuth
tokens and resumable session URLs never reach the browser. No request needs to
exceed the host's 4.5 MB payload limit. The server verifies byte signatures and
Drive ownership/size/type before recording completion.

New vouchers get `Payment Vouchers/<year>/Draft-<upload-group-id>` while uploading.
After preparation the folder is renamed to the assigned voucher number. Financial
records and original PDF checklists stay immutable. Document additions/removals
have separate audit records. Removed prepared documents are kept in Drive and
remain available in the admin-only document history. A temporary rename failure
does not undo a successfully saved voucher; the draft folder name is logged for
later repair and file associations remain intact.

Abandoned upload groups expire after 48 hours. Run cleanup during maintenance
(or add this command to the deployment's existing scheduled maintenance job):

```powershell
npx tsx --tsconfig web/tsconfig.json scripts/finance/cleanup-voucher-uploads.ts
npx tsx --tsconfig web/tsconfig.json scripts/finance/cleanup-voucher-uploads.ts --apply
```

Cleanup locks at most 25 expired, unlinked documents per run, trashes only those
files, and records an audit event. Prepared-voucher documents are excluded. The
first command is a dry run. No recurring scheduler is installed by this feature.
