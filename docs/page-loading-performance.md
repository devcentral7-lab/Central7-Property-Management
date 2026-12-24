# Page loading and Supabase egress

Migration `0076_low_egress_page_loading.sql` supplies the aggregate RPCs used by
the updated web app. Apply it before deploying the web changes to another
environment. It has already been applied and verified on the connected project.

## Changes

- Shared property dropdowns use a server cache with a five-minute lifetime.
  Property saves and changes to cities, complexes, or form options invalidate it.
  The snapshot includes only dropdown metadata, creator names, and the earliest
  property date. Its RPC is executable only by the service role.
- Authentication and the Supabase server client are deduplicated within a render.
  Sessions, role checks, contacts, CRM records, and confidential document access
  are never placed in the shared cache.
- Dashboard counters, task counts, city statistics, and historical chart buckets
  are aggregated in PostgreSQL instead of downloading inventories to count them.
- Independent search requests run together. Sidebar links no longer prefetch
  unrelated pages. Property history, edit data, the editor bundle, and Google
  Drive SDK load when their tools are used.

## Measurements

Verification on 24 December 2026 used the connected database's 10,709 properties.
JSON sizes were calculated inside PostgreSQL; the test did not download the
inventory. These are logical JSON sizes, not a provider billing measurement.

| Data | JSON bytes |
| --- | ---: |
| Previous repeated city rows | 236,142 |
| Distinct city array | 1,167 |
| Complete shared dropdown snapshot | 22,133 |

The distinct city array is 99.5% smaller. The complete snapshot is 90.6% smaller
than the former city rows alone and avoids another Supabase lookup on a cache
hit. Cache misses still occur after expiry, invalidation, or a new deployment.

## Verification

- `scripts/tests/low-egress.integration.mjs`: PostgreSQL aggregate correctness,
  permissions, private scopes, and historical grouping using synthetic data.
- `scripts/tests/low-egress.actions.mjs`: request isolation, shared metadata cache
  reuse and invalidation, and lazy property edit/history loading.
- `scripts/tests/low-egress.live.mjs`: aggregate parity, grants, and payload sizes
  on the connected project. `--apply` installs the migration transactionally if
  its snapshot function is absent; otherwise it only verifies.
- Existing history browser, required-image, and request-task checks also pass.

## Operating within the Free plan

These changes reduce transfer; they do not enforce a monthly usage ceiling.
Monitor the project's Supabase Usage dashboard after deployment. Database/API
responses and private document downloads still contribute to usage. Keep
confidential documents private and check permissions for every download rather
than making them public to obtain caching.

Current accounting is documented in [Supabase's egress guide](https://supabase.com/docs/guides/platform/manage-your-usage/egress).
Measure deployed page timings separately: the payload reductions above do not
represent a measured end-to-end page speed improvement.
