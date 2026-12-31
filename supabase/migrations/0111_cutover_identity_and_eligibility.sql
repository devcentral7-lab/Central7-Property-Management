-- Audit fixes: ID ownership, historical opportunities and current Ikman eligibility.
begin;
create or replace view public.property_list_cards with (security_invoker=true) as
select p.id,p.ref_no,p.ref_seq,p.created_at,p.created_by_name,p.opportunity_type,p.property_type,
  p.city,p.address,p.status,p.currency,p.price_total,p.budget,p.land_size_perch,p.floor_area_sqft,
  p.bedrooms,p.bathrooms,p.do_not_publish,p.contact_name,p.contact_phone_1,p.created_by
from public.properties p;
revoke all on public.property_list_cards from public,anon;
grant select on public.property_list_cards to authenticated;

insert into public.app_settings(key,value) values('opportunity_types','["Sell","Rent Out","Buy","Rent Wanted"]')
on conflict(key) do update set value=(
  select jsonb_agg(v order by first_seen) from (
    select v,min(ordinality) first_seen from jsonb_array_elements(
      coalesce(app_settings.value,'[]')||'["Buy","Rent Wanted"]'::jsonb) with ordinality t(v,ordinality) group by v
  ) s
),updated_at=now();

create or replace function public.my_dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_name text; v_id uuid:=auth.uid(); v_month timestamptz;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  select display_name into v_name from public.profiles where id=v_id;
  v_month:=date_trunc('month',now() at time zone 'Asia/Colombo') at time zone 'Asia/Colombo';
  return (with owned as materialized (
    select * from public.properties where created_by=v_id or (created_by is null and created_by_name=v_name)
  ) select jsonb_build_object(
    'totals',(select jsonb_build_object('total',count(*),'addedThisMonth',count(*) filter(where created_at>=v_month),
      'addedLast30',count(*) filter(where created_at>=now()-interval '30 days')) from owned),
    'byStatus',coalesce((select jsonb_agg(jsonb_build_object('name',status,'count',n)) from (select status,count(*) n from owned group by status) s),'[]'),
    'byType',coalesce((select jsonb_agg(jsonb_build_object('name',property_type,'count',n)) from (select property_type,count(*) n from owned group by property_type) s),'[]'),
    'byOpportunity',coalesce((select jsonb_agg(jsonb_build_object('name',opportunity_type,'count',n)) from (select opportunity_type,count(*) n from owned group by opportunity_type) s),'[]'),
    'ikmanPending',(select count(*) from public.ikman_republish_items where status='pending_owner' and (owner_id=v_id or (owner_id is null and owner_name=v_name))),
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select id,ref_no,created_at,property_type,opportunity_type,city,status,currency,price_total from owned order by created_at desc limit 6) r),'[]'),
    'activity',coalesce((select jsonb_agg(to_jsonb(e) order by e.occurred_at desc) from (
      select id,ref_no,action,comment,occurred_at from public.property_status_events
      where (actor_id=v_id or (actor_id is null and actor_name=v_name)) and archived_at is null order by occurred_at desc limit 8
    ) e),'[]')
  ));
end;$$;
revoke all on function public.my_dashboard_summary() from public,anon;
grant execute on function public.my_dashboard_summary() to authenticated;

-- A direct table update must obey the same invariant as review/completion RPCs.
-- Row locks prevent a concurrent property change from racing an approval.
create function public.guard_ikman_listing_eligibility() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare prop public.properties;
begin
  if new.status::text not in ('approved_by_owner','approved_by_admin','republished') then return new; end if;
  if tg_op='UPDATE' then
    if new.status is not distinct from old.status and new.property_id is not distinct from old.property_id
      and new.ref_no is not distinct from old.ref_no then return new; end if;
  end if;
  select * into prop from public.properties where id=new.property_id for share;
  if prop.id is null or prop.ref_no is distinct from new.ref_no then raise exception 'Property identity no longer matches this request'; end if;
  if prop.status::text<>'Active' or prop.do_not_publish then raise exception 'Only active properties allowed for publication can be republished'; end if;
  return new;
end;$$;
revoke all on function public.guard_ikman_listing_eligibility() from public,anon,authenticated;
create trigger guard_ikman_listing_eligibility before insert or update on public.ikman_republish_items
  for each row execute function public.guard_ikman_listing_eligibility();

-- ID-assigned requests must not be decided through a conflicting name fallback.
create or replace function public.decide_ikman_request(p_item_id uuid,p_decision text,p_note text default null) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_item public.ikman_republish_items; v_name text;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  if p_decision is null or p_decision not in ('Republish','Drop','Lost','Hold','Closed') then raise exception 'Choose a valid Ikman decision'; end if;
  if length(coalesce(p_note,''))>2000 then raise exception 'Notes must be 2000 characters or less'; end if;
  select * into v_item from public.ikman_republish_items where id=p_item_id for update;
  if not found then raise exception 'Request not found'; end if;
  v_name:=public.current_display_name();
  if not public.is_admin() and not (coalesce(v_item.owner_id=auth.uid(),false) or (v_item.owner_id is null and coalesce(v_item.owner_name=v_name,false))) then raise exception 'Only the assigned user can decide this request'; end if;
  if v_item.status::text<>'pending_owner' then raise exception 'This request is no longer waiting on a user decision'; end if;
  update public.ikman_republish_items set
    status=case when p_decision='Republish' then 'approved_by_owner'::public.ikman_republish_item_status else 'declined_by_owner'::public.ikman_republish_item_status end,
    owner_decision=p_decision,owner_decided_at=now(),owner_decided_by=auth.uid(),owner_decided_by_name=v_name,
    owner_note=nullif(btrim(p_note),''),suppressed_until=null where id=p_item_id;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
  values('queue',case when p_decision='Republish' then 'ikman_republish_approved' else 'ikman_republish_declined' end,
    auth.uid(),v_name,'staff','property',v_item.property_id::text,v_item.ref_no,'Ikman decision: '||p_decision||' for '||v_item.ref_no,
    jsonb_build_object('item_id',p_item_id,'decision',p_decision,'note',nullif(btrim(p_note),'')));
end;$$;
drop policy if exists ikman_republish_items_owner_select on public.ikman_republish_items;
create policy ikman_republish_items_owner_select on public.ikman_republish_items for select to authenticated
using(public.is_staff() and (public.is_admin() or owner_id=auth.uid() or (owner_id is null and owner_name=public.current_display_name())));

notify pgrst,'reload schema';
commit;
