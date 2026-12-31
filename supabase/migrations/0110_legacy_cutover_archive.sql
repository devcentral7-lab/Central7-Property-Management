-- Private recovery/provenance records. This schema is not exposed through PostgREST.
create schema if not exists legacy_migration;
revoke all on schema legacy_migration from public,anon,authenticated,service_role;
create table if not exists legacy_migration.runs(
  id uuid primary key,plan_sha256 text not null unique,source_project text not null,target_project text not null,
  started_at timestamptz not null default now(),committed_at timestamptz,summary jsonb not null,
  source_hashes jsonb not null,backup_path text not null
);
create table if not exists legacy_migration.before_state(
  run_id uuid not null references legacy_migration.runs(id),table_name text not null,
  row_count integer not null,rows jsonb not null,primary key(run_id,table_name)
);
create table if not exists legacy_migration.source_data(
  run_id uuid not null references legacy_migration.runs(id),source_name text not null,
  rows jsonb not null,primary key(run_id,source_name)
);
alter table legacy_migration.runs enable row level security;
alter table legacy_migration.before_state enable row level security;
alter table legacy_migration.source_data enable row level security;
revoke all on all tables in schema legacy_migration from public,anon,authenticated,service_role;
