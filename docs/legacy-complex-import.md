# Import apartment complexes from the legacy system

**Cutover preparation:** `--apply` and `--unlink-extras` are currently blocked
before a database connection opens. The apply examples below describe the older
importer, not an available cutover command. Use `npm run migrate:compare -- --fresh`
and follow [migration-cutover.md](migration-cutover.md). No directory removal or
property unlinking is authorized by generating a comparison.

This command reads only the legacy `Apartment Complexes` directory. It adds missing
complexes and fills empty details in the new `apartment_complexes` table. It does
not modify property listings, their links, users, CRM records or publishing queues.

Configure `LEGACY_SUPABASE_URL`, `LEGACY_SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`
and the new project's `DATABASE_URL` in the root `.env`. Never commit credentials.

```sh
npm run migrate:complexes
npm run migrate:complexes -- --apply
```

The default is a read-only preview. Review its `plan.json` before applying. Each
run saves the source rows, a full complex-table snapshot (not a full database
backup) and the plan under
`data/clean/complex-imports/<timestamp-and-run-id>/`. These business-data files
are ignored by Git. A successful apply also saves `after.json` and `result.json`.
Keep the successful run's folder as the migration record.

The mapped fields are Name, Location, Default Amenities, Added By, Developer,
Address and Built on (a four-digit year). Names and locations use the existing
legacy alias and cleanup rules. Existing nonempty values win when they differ
from legacy; differences appear in `plan.json` under `preserved`. Amenities only
fill an empty list. Existing IDs, timestamps and extra management details remain
unchanged. Legacy does not supply creation dates, so new rows receive the
database's default creation time at import.

Ambiguous name matches, conflicting source duplicates, invalid years and
placeholders appear in `skipped`; an apply with skipped records rolls back.
The importer holds a brief write lock on the complex table and performs all
inserts, fills and checks in one transaction. It verifies every existing field,
every inserted detail and that repeating the same import would make no changes
before committing. It never writes to the legacy database.

The Apartment Complexes page reads the updated records directly. Property
dropdown metadata uses a five-minute cache; after that cache refreshes, newly
imported complexes also appear in the property form.

Validation:

```sh
npx tsx scripts/tests/complex-import.test.ts
npm run typecheck
```

## Match the legacy directory exactly

The additive import above deliberately retains new-system entries and populated
fields. For an authoritative reconciliation, preview with:

```sh
npm run migrate:complexes-exact
```

This compares the complete name set and all seven mapped fields. Its plan includes
complexes to remove and properties that reference them. Unlike the additive
import, legacy values replace differing shared fields, including clearing values
when legacy is blank. IDs and details that have no legacy equivalent are retained
for the surviving complexes. Whitespace and Colombo location formatting use the
existing cleanup rules.

Apply only after reviewing that plan:

```sh
npm run migrate:complexes-exact -- --apply
```

If removed entries have property links, the script looks up each affected
property's legacy complex. It remaps a link only when that source names a specific
complex in the authoritative directory. It refuses unresolved links unless the
operator explicitly passes `--unlink-extras` after deciding that these properties
should be left without a selected complex. It retains their former complex label
in `type_attributes.apartment_complex_name` and preserves their other details.
No property record is deleted. An existing property update trigger may advance
`updated_at` for a changed link.

Each run saves full complex records, affected property records, source records
and a detailed plan under `data/clean/complex-reconciliation/<run>/`. All changes
are transactional. Before commit, the command verifies the exact directory and
shared-field parity, unchanged extra details on retained complexes, and retention
of all affected properties and their other fields. Concurrent directory or link
changes abort the reconciliation so the comparison can be repeated.

```sh
npx tsx scripts/tests/complex-parity.test.ts
```
