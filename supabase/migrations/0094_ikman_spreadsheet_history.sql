-- Archive the supplied workbook independently of the active request lifecycle.
begin;
create table public.ikman_history_imports (
  id uuid primary key default gen_random_uuid(),
  source_file text not null,
  file_sha256 text not null check(length(file_sha256)=64),
  source_fingerprint text not null unique check(length(source_fingerprint)=64),
  sheet_names text[] not null,
  row_count integer not null check(row_count>0),
  summary jsonb not null default '{}',
  imported_at timestamptz not null default now(),
  imported_by_name text not null default 'System import'
);
create table public.ikman_spreadsheet_history (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.ikman_history_imports(id) on delete restrict,
  source_order integer not null check(source_order>0),
  source_sheet text not null,
  source_row integer not null check(source_row>1),
  source_values jsonb not null check(jsonb_typeof(source_values)='array'),
  source_hash text not null check(length(source_hash)=64),
  ref_no text not null,
  staff_name text not null,
  decision text check(decision in ('Republish','Drop','Lost','Hold','Closed','New Ad Published')),
  raw_decision text not null,
  property_id uuid references public.properties(id) on delete set null,
  matched_ref_no text,
  staff_id uuid references public.profiles(id) on delete set null,
  reference_state text not null check(reference_state in ('matched','unmatched','invalid','ambiguous')),
  issues text[] not null default '{}',
  unique(import_id,source_order),
  unique(import_id,source_sheet,source_row)
);
create index ikman_spreadsheet_history_property_idx on public.ikman_spreadsheet_history(property_id,source_order);
create index ikman_spreadsheet_history_decision_idx on public.ikman_spreadsheet_history(decision,source_order);
create index ikman_spreadsheet_history_staff_idx on public.ikman_spreadsheet_history(staff_name,source_order);
alter table public.ikman_history_imports enable row level security;
alter table public.ikman_spreadsheet_history enable row level security;
revoke all on public.ikman_history_imports,public.ikman_spreadsheet_history from public,anon,authenticated;
grant select on public.ikman_history_imports,public.ikman_spreadsheet_history to authenticated;
grant all on public.ikman_history_imports,public.ikman_spreadsheet_history to service_role;
create policy ikman_history_imports_admin_read on public.ikman_history_imports for select to authenticated using(public.is_admin());
create policy ikman_spreadsheet_history_admin_read on public.ikman_spreadsheet_history for select to authenticated using(public.is_admin());

create function public.ikman_spreadsheet_history_page(p_query text default '',p_decision text default '',p_staff text default '',p_match text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_page integer:=greatest(1,coalesce(p_page,1)); v_q text:=left(btrim(coalesce(p_query,'')),100);
  v_rows jsonb; v_imports jsonb; v_staff jsonb; v_total bigint;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  select count(*) into v_total from public.ikman_spreadsheet_history h
    where (v_q='' or strpos(lower(h.ref_no),lower(v_q))>0 or strpos(lower(h.staff_name),lower(v_q))>0)
      and (coalesce(p_decision,'')='' or h.decision=p_decision or (p_decision='blank' and h.raw_decision=''))
      and (coalesce(p_staff,'')='' or h.staff_name=p_staff)
      and (coalesce(p_match,'')='' or h.reference_state=p_match or (p_match='review' and cardinality(h.issues)>0));
  select coalesce(jsonb_agg(to_jsonb(r) order by r.imported_at desc,r.source_order),'[]') into v_rows from (
    select h.id,h.ref_no,h.staff_name,h.decision,h.raw_decision,h.source_sheet,h.source_row,h.source_order,
      h.reference_state,case when h.property_id is not null then h.matched_ref_no else null end matched_ref_no,h.issues,i.source_file,i.imported_at
    from public.ikman_spreadsheet_history h join public.ikman_history_imports i on i.id=h.import_id
    where (v_q='' or strpos(lower(h.ref_no),lower(v_q))>0 or strpos(lower(h.staff_name),lower(v_q))>0)
      and (coalesce(p_decision,'')='' or h.decision=p_decision or (p_decision='blank' and h.raw_decision=''))
      and (coalesce(p_staff,'')='' or h.staff_name=p_staff)
      and (coalesce(p_match,'')='' or h.reference_state=p_match or (p_match='review' and cardinality(h.issues)>0))
    order by i.imported_at desc,h.source_order limit 25 offset (v_page::bigint-1)*25
  ) r;
  select coalesce(jsonb_agg(to_jsonb(i) order by i.imported_at desc),'[]') into v_imports from (
    select source_file,row_count,imported_at from public.ikman_history_imports order by imported_at desc limit 10
  ) i;
  select coalesce(jsonb_agg(staff_name order by staff_name),'[]') into v_staff from (select distinct staff_name from public.ikman_spreadsheet_history where staff_name<>'') s;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'imports',v_imports,'staff',v_staff);
end;$$;
revoke all on function public.ikman_spreadsheet_history_page(text,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.ikman_spreadsheet_history_page(text,text,text,text,integer) to authenticated;
notify pgrst,'reload schema';
commit;
