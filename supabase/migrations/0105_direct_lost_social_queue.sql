-- Lost joins Drop and Closed in the automatic platform-update queue.
-- Keep existing task identities, platform progress and recorded completion actors.
begin;

create or replace function public.route_drop_closed_social_queue() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.approved_action in ('Drop','Lost','Closed') and new.completed_at is null
    and cardinality(new.requested_platforms)>0 and new.approved_at is null then
    new.approved_at:=now();
    new.approved_by:='System (automatic routing)';
  end if;
  return new;
end;$$;

create or replace function public.log_direct_social_queue_routing() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.approved_action not in ('Drop','Lost','Closed') or new.completed_at is not null or new.approved_at is null then return new; end if;
  if tg_op='UPDATE' then
    if old.approved_at is not null and new.source_request_id is not distinct from old.source_request_id
      and new.approved_action is not distinct from old.approved_action then return new; end if;
  end if;
  insert into public.audit_log(category,action,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
  values('queue','auto_queue','System','system','property',new.property_id::text,new.ref_no,
    new.approved_action||' sent directly to social media queue',
    jsonb_build_object('queue_action',new.approved_action,'platforms',new.requested_platforms,'request_event_id',new.source_request_id));
  return new;
end;$$;

create or replace function public.sync_queue_change_tasks() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_done text[]; v_state text; v_note text;
begin
  if tg_op='DELETE' then
    update public.change_request_tasks set status='superseded',status_note='The queue request was removed',updated_at=now()
      where queue_id=old.id and status in ('pending','in_progress');
    return old;
  end if;
  if tg_op='UPDATE' and new.source_request_id is distinct from old.source_request_id then
    update public.change_request_tasks set status='superseded',status_note='Replaced by a newer request',updated_at=now()
      where queue_id=new.id and status in ('pending','in_progress') and request_event_id is distinct from new.source_request_id;
  end if;
  update public.change_request_tasks set queue_id=new.id,queue_request_id=new.source_request_id
    where request_event_id=new.source_request_id;
  update public.change_request_tasks t set status='superseded',status_note='Replaced by a newer request',updated_at=now()
    where t.ref_no=new.ref_no and t.status in ('pending','in_progress') and t.request_action<>'Data Change'
      and t.queue_id is null and t.created_at<(select occurred_at from public.property_status_events where id=new.source_request_id);
  select coalesce(array_agg(p),'{}') into v_done from unnest(new.requested_platforms::text[]) p
    where coalesce(new.platform_dates,'{}'::jsonb) ? p;
  v_state:=case when new.completed_at is not null then 'completed' when new.approved_at is not null then 'in_progress' else 'pending' end;
  v_note:=case when new.completed_at is not null then 'All requested platform updates completed'
    when new.approved_at is null then 'Awaiting admin approval'
    when cardinality(v_done)>0 then cardinality(v_done)::text||' of '||cardinality(new.requested_platforms)::text||' platforms completed'
    when new.approved_action in ('Drop','Lost','Closed') then 'Sent directly to social media; waiting for platform updates'
    else 'Approved; waiting for platform updates' end;
  update public.change_request_tasks set status=v_state,status_note=v_note,platforms=new.requested_platforms::text[],platforms_done=v_done,
    started_at=case when new.approved_at is not null then coalesce(started_at,new.approved_at) else started_at end,
    started_by_name=coalesce(started_by_name,new.approved_by),
    updated_by_name=case when new.completed_at is not null then new.completed_by else new.approved_by end,
    completed_at=new.completed_at,updated_at=now()
    where queue_id=new.id and queue_request_id is not distinct from new.source_request_id and status<>'declined';
  return new;
end;$$;

revoke all on function public.route_drop_closed_social_queue(),public.log_direct_social_queue_routing(),public.sync_queue_change_tasks() from public,anon,authenticated;

-- Move only unfinished Lost requests that still need platform updates.
-- Normal queue triggers record automatic routing and advance their linked tasks.
update public.social_media_queue
set approved_at=now(),approved_by='System (automatic routing)'
where approved_action='Lost' and approved_at is null and completed_at is null
  and cardinality(requested_platforms)>0;

notify pgrst,'reload schema';
commit;
