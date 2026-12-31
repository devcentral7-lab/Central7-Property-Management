# Central7 Property Management (Pulse rebuild)

Node.js + Supabase rebuild of the Central7 Pulse Google Apps Script system.

## What's in this repo so far (Phase 1)

| Path | Purpose |
|------|---------|
| [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) | Optimized typed schema, indexes, `next_property_ref()`, list card view, dashboard RPC |
| [`supabase/migrations/0002_rls.sql`](supabase/migrations/0002_rls.sql) | Row Level Security policies |
| [`docs/schema-mapping.md`](docs/schema-mapping.md) | Legacy column → new column map |
| [`scripts/migrate/`](scripts/migrate/) | Export → profile → clean → load pipeline |
| [`data/raw|clean|rejected/`](data/) | Local migration datasets (gitignored contents) |
| [`.cursor/plans/c7_rebuild_plan.md`](.cursor/plans/c7_rebuild_plan.md) | Full project plan |

## Performance rule

No API may load the entire `properties` table. Login uses a slim bootstrap; lists are paginated SQL.

## Setup

1. Create a **new** Supabase project (do not mutate the live legacy DB).
2. For a fresh environment, apply the complete reviewed numbered schema sequence.
   For the existing new-system database, follow [the cutover runbook](docs/migration-cutover.md);
   do not reset it or replay the initial schema. Applying only `0001` and `0002`
   does not provide the current application schema.
3. Copy `.env.example` → `.env` and fill keys.
4. `npm install`

## Migrate legacy data

The authorized production cutover committed on **31 December 2026**. See
[the cutover runbook](docs/migration-cutover.md) for its run identity, backup,
validation evidence and execution safeguards. The comparison commands below
remain read-only. Older overwrite/import scripts remain blocked; they are not
the transactional cutover executor.

```sh
npm run migrate:compare -- --fresh
# Refresh finance from the exact Google spreadsheet used by the legacy code:
npm run migrate:finance-source -- --read
# Pass the exported path to compare using verified live finance:
npm run migrate:compare -- --fresh "--workbook=<exported workbook path>"
# Rebuild reports offline using the directory printed by the snapshot command:
npm run migrate:compare -- --snapshot=data/clean/migration-snapshots/<run>
npm run migrate:typecheck
npm run migrate:test-safety
```

See [the cutover runbook](docs/migration-cutover.md) for coverage, conflict review,
backup and restore requirements, and the completed cutover procedure.
`migrate:export` now creates immutable redacted comparison snapshots; it no longer
overwrites `data/raw/`. `migrate:sync` is an alias for the read-only comparison.
Staff/agent passwords and Auth accounts are not imported or changed.
The user's authority decisions are saved in `config/migration-authority.json`:
legacy properties/complexes/finance win, and current staff accounts are retained.
This records business winner selection only and never enables migration writes.

## Next (Phase 5)

Next.js app lives in [`web/`](web/). See [`web/README.md`](web/README.md).

```bash
cd web
cp .env.example .env.local   # fill NEXT_PUBLIC_SUPABASE_* from root .env
npm run dev
```

Seed a staff login (from repo root):

```bash
npm run seed:staff -- you@email.com 'TempPass123!' Keerthie Admin
```
