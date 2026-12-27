-- A Data Change can only be completed after a real edit to the same listing.
begin;

alter table public.properties add column last_content_change_at timestamptz;
comment on column public.properties.last_content_change_at is
  'Database-maintained time of the last real listing edit; unchanged saves and metadata updates do not count.';

-- Preserve eligibility for existing requests whose edits were already audited.
-- Do not infer an edit from updated_at: no-op saves also change that timestamp.
alter table public.properties disable trigger properties_set_updated_at;
update public.properties p set last_content_change_at=edits.changed_at
from (
  select subject_id,max(occurred_at) as changed_at from public.audit_log a
  where category='property' and action='update' and subject_type='property'
    and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(a.details->'changes')='array'
        then a.details->'changes' else '[]'::jsonb end) c
      where c ? 'from' and c ? 'to' and c->'from' is distinct from c->'to'
    )
  group by subject_id
) edits where edits.subject_id=p.id::text and exists (
  select 1 from public.property_status_events e where e.property_id=p.id
    and e.action='Data Change' and e.resolved_at is null and e.archived_at is null
    and e.occurred_at<edits.changed_at
);
alter table public.properties enable trigger properties_set_updated_at;

create function public.track_property_content_change() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare
  ignored text[]:=array['id','ref_no','ref_seq','created_at','updated_at','created_by','created_by_name','legacy_raw','last_content_change_at'];
  before_content jsonb;
  after_content jsonb;
begin
  if tg_op='INSERT' then new.last_content_change_at:=null; return new; end if;
  before_content:=to_jsonb(old)-ignored;
  after_content:=to_jsonb(new)-ignored;
  -- Amenity order has no effect on the listing.
  before_content:=before_content||jsonb_build_object('amenities',
    (select coalesce(jsonb_agg(v order by v),'[]') from (select distinct v from jsonb_array_elements_text(coalesce(before_content->'amenities','[]')) v) s));
  after_content:=after_content||jsonb_build_object('amenities',
    (select coalesce(jsonb_agg(v order by v),'[]') from (select distinct v from jsonb_array_elements_text(coalesce(after_content->'amenities','[]')) v) s));
  new.last_content_change_at:=case when before_content is distinct from after_content
    then clock_timestamp() else old.last_content_change_at end;
  return new;
end;$$;
revoke all on function public.track_property_content_change() from public,anon,authenticated;
create trigger track_property_content_change before insert or update on public.properties
  for each row execute function public.track_property_content_change();

create function public.require_data_change_saved_edit() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed_at timestamptz; property_id uuid; requested_at timestamptz;
begin
  if new.action<>'Data Change' or new.resolved_at is null then return new; end if;
  if tg_op='UPDATE' then
    if old.resolved_at is not null then return new; end if;
    property_id:=old.property_id; requested_at:=old.occurred_at;
  else
    property_id:=new.property_id; requested_at:=new.occurred_at;
  end if;
  select p.last_content_change_at into changed_at from public.properties p
    where p.id=property_id for share;
  if changed_at is null or changed_at<=requested_at then
    raise exception 'Edit and save this property after the Data Change request before marking it as done.';
  end if;
  return new;
end;$$;
revoke all on function public.require_data_change_saved_edit() from public,anon,authenticated;
create trigger require_data_change_saved_edit before insert or update of resolved_at on public.property_status_events
  for each row execute function public.require_data_change_saved_edit();

commit;
