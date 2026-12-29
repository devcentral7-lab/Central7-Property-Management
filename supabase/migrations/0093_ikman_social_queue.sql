-- Approved Ikman work belongs to the social queue. Raw business-table access
-- and administrator approval permissions remain unchanged.
begin;

create function public.ikman_social_queue(p_done boolean default false,p_query text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_total bigint; v_pending bigint; v_done bigint; v_rows jsonb;
  v_page integer:=greatest(1,coalesce(p_page,1)); v_q text:=left(btrim(coalesce(p_query,'')),100);
begin
  if not (public.is_staff() or public.is_social_media_manager()) or not public.can_access_social_media_queue() then
    raise exception 'Only authorized social media queue operators can view Ikman work';
  end if;
  select count(*) filter(where status='approved_by_admin'),count(*) filter(where status='republished')
    into v_pending,v_done from public.ikman_republish_items where status in ('approved_by_admin','republished');
  select count(*) into v_total from public.ikman_republish_items
    where status=case when coalesce(p_done,false) then 'republished'::public.ikman_republish_item_status else 'approved_by_admin'::public.ikman_republish_item_status end
      and (v_q='' or strpos(lower(ref_no),lower(v_q))>0);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.work_at desc,r.id desc),'[]') into v_rows from (
    select i.id,i.ref_no,i.owner_note,i.admin_reviewed_at,i.admin_reviewed_by_name,i.admin_review_note,
      i.admin_completed_at,i.admin_completed_by_name,
      coalesce(case when coalesce(p_done,false) then i.admin_completed_at else i.admin_reviewed_at end,i.created_at) work_at,
      p.property_type,p.opportunity_type,p.city,p.status listing_status
    from public.ikman_republish_items i left join public.properties p on p.id=i.property_id
    where i.status=case when coalesce(p_done,false) then 'republished'::public.ikman_republish_item_status else 'approved_by_admin'::public.ikman_republish_item_status end
      and (v_q='' or strpos(lower(i.ref_no),lower(v_q))>0)
    order by work_at desc,i.id desc limit 25 offset (v_page::bigint-1)*25
  ) r;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page,'pendingCount',v_pending,'doneCount',v_done);
end;$$;
revoke all on function public.ikman_social_queue(boolean,text,integer) from public,anon,authenticated;
grant execute on function public.ikman_social_queue(boolean,text,integer) to authenticated;

create or replace function public.complete_ikman_requests(p_item_ids uuid[]) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ids uuid[]; v_refs text[]; v_count integer; v_name text;
begin
  if not (public.is_staff() or public.is_social_media_manager()) or not public.can_access_social_media_queue() then
    raise exception 'Only authorized social media queue operators can complete Ikman requests';
  end if;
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
revoke all on function public.complete_ikman_requests(uuid[]) from public,anon,authenticated;
grant execute on function public.complete_ikman_requests(uuid[]) to authenticated;

create or replace function public.social_dashboard_queue_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_social jsonb;
begin
  if not (public.is_staff() or public.is_social_media_manager()) or not public.can_access_social_media_queue() then
    raise exception 'Not authorized';
  end if;
  select jsonb_build_object('first_done',min(completed_at),'first_approved',min(approved_at),
    'pendingPublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action in ('Publish','New Ad Published')),
    'pendingRepublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action='Republish'),
    'pendingOther',count(*) filter(where approved_at is not null and completed_at is null and coalesce(approved_action,'') not in ('Publish','New Ad Published','Republish')),
    'doneTotal',count(*) filter(where approved_at is not null and completed_at is not null)) into v_social from public.social_media_queue;
  return v_social || (select jsonb_build_object('ikmanPending',count(*) filter(where status='approved_by_admin'),
    'ikmanDone',count(*) filter(where status='republished')) from public.ikman_republish_items where status in ('approved_by_admin','republished'));
end;$$;
revoke all on function public.social_dashboard_queue_summary() from public,anon,authenticated;
grant execute on function public.social_dashboard_queue_summary() to authenticated;
notify pgrst,'reload schema';
commit;
