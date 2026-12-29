-- Ikman-only decisions: never change listing status or the social media queue.
begin;
alter table public.ikman_republish_items
  add column owner_decision text check(owner_decision in ('Republish','Drop','Lost','Hold','Closed')),
  add column owner_decided_by uuid references public.profiles(id) on delete set null,
  add column owner_decided_by_name text,
  add column admin_reviewed_at timestamptz,
  add column admin_reviewed_by uuid references public.profiles(id) on delete set null,
  add column admin_reviewed_by_name text,
  add column admin_review_note text;

-- Existing owner approvals must now pass the new admin review. Completed
-- history stays completed, and no old owner decline is given an invented reason.
update public.ikman_republish_items set owner_decision='Republish'
  where status in ('approved_by_owner','republished');
drop index public.ikman_republish_items_open_ref_uidx;
create unique index ikman_republish_items_open_ref_uidx
  on public.ikman_republish_items(ref_no)
  where status in ('pending_owner','approved_by_owner','approved_by_admin');
create index ikman_republish_items_admin_ready_idx on public.ikman_republish_items(created_at desc)
  where status='approved_by_admin';
create index ikman_republish_items_owner_history_idx on public.ikman_republish_items(owner_id,created_at desc);
create index ikman_republish_items_owner_name_history_idx on public.ikman_republish_items(owner_name,created_at desc);

-- Decisions go through checked RPCs; callers cannot rewrite ownership or
-- bypass review by directly updating their request with the REST API.
drop policy if exists ikman_republish_items_owner_decide on public.ikman_republish_items;
drop policy if exists ikman_republish_items_owner_select on public.ikman_republish_items;
create policy ikman_republish_items_owner_select on public.ikman_republish_items for select to authenticated
  using(public.is_staff() and (public.is_admin() or owner_id=auth.uid() or owner_name=public.current_display_name()));

create function public.guard_ikman_completion() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  if new.status='republished' and old.status not in ('approved_by_admin','republished') then
    raise exception 'Admin approval is required before marking this request republished';
  end if;
  return new;
end;$$;
revoke all on function public.guard_ikman_completion() from public,anon,authenticated;
create trigger guard_ikman_completion before update of status on public.ikman_republish_items
  for each row execute function public.guard_ikman_completion();

create function public.decide_ikman_request(p_item_id uuid,p_decision text,p_note text default null) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_item public.ikman_republish_items%rowtype; v_name text;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  if p_decision is null or p_decision not in ('Republish','Drop','Lost','Hold','Closed') then raise exception 'Choose a valid Ikman decision'; end if;
  if length(coalesce(p_note,''))>2000 then raise exception 'Notes must be 2000 characters or less'; end if;
  v_name:=public.current_display_name();
  select * into v_item from public.ikman_republish_items where id=p_item_id for update;
  if not found then raise exception 'Request not found'; end if;
  if not public.is_admin() and not (coalesce(v_item.owner_id=auth.uid(),false) or coalesce(v_item.owner_name=v_name,false)) then raise exception 'Only the assigned user can decide this request'; end if;
  if v_item.status<>'pending_owner' then raise exception 'This request is no longer waiting on a user decision'; end if;
  update public.ikman_republish_items set
    status=case when p_decision='Republish' then 'approved_by_owner'::public.ikman_republish_item_status else 'declined_by_owner'::public.ikman_republish_item_status end,
    owner_decision=p_decision,owner_decided_at=now(),owner_decided_by=auth.uid(),owner_decided_by_name=v_name,
    owner_note=nullif(btrim(p_note),''),suppressed_until=null where id=p_item_id;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
    values('queue',case when p_decision='Republish' then 'ikman_republish_approved' else 'ikman_republish_declined' end,
      auth.uid(),v_name,'staff','property',v_item.property_id::text,v_item.ref_no,
      'Ikman decision: '||p_decision||' for '||v_item.ref_no,
      jsonb_build_object('item_id',p_item_id,'decision',p_decision,'note',nullif(btrim(p_note),'')));
end;$$;

create function public.review_ikman_request(p_item_id uuid,p_approve boolean,p_note text default null) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_item public.ikman_republish_items%rowtype; v_name text;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_approve is null then raise exception 'Choose approve or decline'; end if;
  if length(coalesce(p_note,''))>2000 then raise exception 'Notes must be 2000 characters or less'; end if;
  select * into v_item from public.ikman_republish_items where id=p_item_id for update;
  if not found then raise exception 'Request not found'; end if;
  if v_item.status<>'approved_by_owner' then raise exception 'This request is no longer awaiting admin approval'; end if;
  v_name:=public.current_display_name();
  update public.ikman_republish_items set
    status=case when p_approve then 'approved_by_admin'::public.ikman_republish_item_status else 'declined_by_admin'::public.ikman_republish_item_status end,
    admin_reviewed_at=now(),admin_reviewed_by=auth.uid(),admin_reviewed_by_name=v_name,admin_review_note=nullif(btrim(p_note),'')
    where id=p_item_id;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
    values('queue',case when p_approve then 'ikman_republish_admin_approved' else 'ikman_republish_admin_declined' end,
      auth.uid(),v_name,'staff','property',v_item.property_id::text,v_item.ref_no,
      case when p_approve then 'Approved' else 'Declined' end||' Ikman republish for '||v_item.ref_no,
      jsonb_build_object('item_id',p_item_id,'note',nullif(btrim(p_note),'')));
end;$$;

create function public.complete_ikman_requests(p_item_ids uuid[]) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ids uuid[]; v_refs text[]; v_count integer; v_name text;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  select array_agg(distinct id order by id) into v_ids from unnest(p_item_ids) id where id is not null;
  if coalesce(cardinality(v_ids),0)=0 or cardinality(v_ids)>200 then raise exception 'Select between 1 and 200 requests'; end if;
  perform id from public.ikman_republish_items where id=any(v_ids) order by id for update;
  select count(*) into v_count from public.ikman_republish_items where id=any(v_ids) and status='approved_by_admin';
  if v_count<>cardinality(v_ids) then raise exception 'Only admin-approved requests can be marked republished. Refresh the queue'; end if;
  v_name:=public.current_display_name();
  update public.ikman_republish_items set status='republished',admin_completed_at=now(),admin_completed_by=auth.uid(),admin_completed_by_name=v_name where id=any(v_ids);
  select array_agg(ref_no order by ref_no) into v_refs from public.ikman_republish_items where id=any(v_ids);
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_label,summary,details)
    values('queue','ikman_republish_completed',auth.uid(),v_name,'staff','property',v_refs[1],
      'Marked '||v_count||' listing(s) republished on Ikman',jsonb_build_object('refs',v_refs,'item_ids',v_ids));
  return v_count;
end;$$;

-- Small, paginated response; users see their own requests through every stage.
create function public.my_ikman_requests(p_status text default '',p_query text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_counts jsonb; v_total bigint; v_rows jsonb; v_page integer:=greatest(1,coalesce(p_page,1)); v_name text; v_q text:=left(btrim(coalesce(p_query,'')),100);
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  v_name:=public.current_display_name();
  select coalesce(jsonb_object_agg(status,n),'{}') into v_counts from (
    select status,count(*) n from public.ikman_republish_items where owner_id=auth.uid() or owner_name=v_name group by status
  ) counts;
  select count(*) into v_total from public.ikman_republish_items
    where (owner_id=auth.uid() or owner_name=v_name) and (coalesce(p_status,'')='' or status::text=p_status)
      and (v_q='' or strpos(lower(ref_no),lower(v_q))>0 or strpos(lower(coalesce(owner_note,'')),lower(v_q))>0);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc),'[]') into v_rows from (
    select i.id,i.ref_no,i.status,i.owner_decision,i.owner_note,i.owner_decided_at,i.owner_decided_by_name,
      i.admin_reviewed_at,i.admin_reviewed_by_name,i.admin_review_note,i.admin_completed_at,i.admin_completed_by_name,
      i.created_at,p.property_type,p.opportunity_type,p.city
    from public.ikman_republish_items i left join public.properties p on p.id=i.property_id
    where (i.owner_id=auth.uid() or i.owner_name=v_name) and (coalesce(p_status,'')='' or i.status::text=p_status)
      and (v_q='' or strpos(lower(i.ref_no),lower(v_q))>0 or strpos(lower(coalesce(i.owner_note,'')),lower(v_q))>0)
    order by i.created_at desc,i.id desc limit 25 offset (v_page::bigint-1)*25
  ) r;
  return jsonb_build_object('rows',v_rows,'counts',v_counts,'total',v_total,'page',v_page);
end;$$;

revoke all on function public.decide_ikman_request(uuid,text,text),public.review_ikman_request(uuid,boolean,text),public.complete_ikman_requests(uuid[]),public.my_ikman_requests(text,text,integer) from public,anon,authenticated;
grant execute on function public.decide_ikman_request(uuid,text,text),public.review_ikman_request(uuid,boolean,text),public.complete_ikman_requests(uuid[]),public.my_ikman_requests(text,text,integer) to authenticated;

-- Keep the existing low-egress dashboard aggregate, changing only its ready
-- status predicate. Other dashboard metrics and role checks stay intact.
do $$ declare v_sql text; begin
  if to_regprocedure('public.admin_dashboard_bundle(timestamptz,timestamptz,boolean)') is not null then
    select pg_get_functiondef('public.admin_dashboard_bundle(timestamptz,timestamptz,boolean)'::regprocedure) into v_sql;
    execute replace(v_sql,'''approved_by_owner''','''approved_by_admin''');
  end if;
end;$$;
notify pgrst,'reload schema';
commit;
