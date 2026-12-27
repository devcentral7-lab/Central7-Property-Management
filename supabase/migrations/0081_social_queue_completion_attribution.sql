-- Approval and queue completion are separate actions, often by different staff.
begin;
alter table public.social_media_queue add column completed_by text;
comment on column public.social_media_queue.completed_by is
  'Name of the authenticated person who marked this queue task done, independent of approved_by.';

create or replace function public.sync_queue_change_tasks() returns trigger
language plpgsql security definer set search_path=public as $$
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
    when new.approved_action in ('Drop','Closed') then 'Sent directly to social media; waiting for platform updates'
    else 'Approved; waiting for platform updates' end;
  update public.change_request_tasks set status=v_state,status_note=v_note,platforms=new.requested_platforms::text[],platforms_done=v_done,
    started_at=case when new.approved_at is not null then coalesce(started_at,new.approved_at) else started_at end,
    started_by_name=coalesce(started_by_name,new.approved_by),
    updated_by_name=case when new.completed_at is not null then new.completed_by else new.approved_by end,
    completed_at=new.completed_at,updated_at=now()
    where queue_id=new.id and queue_request_id is not distinct from new.source_request_id and status<>'declined';
  return new;
end;$$;

-- Recover only an unambiguous audit for this exact queue item and completion.
-- Approvers and per-platform tickers are not evidence of who pressed Mark done.
alter table public.social_media_queue disable trigger social_media_queue_set_updated_at;
update public.social_media_queue q set completed_by=history.actor_name
from (
  select q.id,min(a.actor_name) as actor_name
  from public.social_media_queue q join public.audit_log a
    on a.subject_id=q.id::text and a.subject_label=q.ref_no
    and a.category='queue' and a.action='publish'
    and a.occurred_at>=q.completed_at and a.occurred_at<q.completed_at+interval '5 minutes'
    and nullif(btrim(a.actor_name),'') is not null
  where q.completed_at is not null
  group by q.id having count(*)=1
) history where history.id=q.id;
alter table public.social_media_queue enable trigger social_media_queue_set_updated_at;
-- Unknown historical completers must not continue to show the approver in tasks.
update public.change_request_tasks t set updated_by_name=q.completed_by
from public.social_media_queue q where q.completed_at is not null
  and t.queue_id=q.id and t.queue_request_id is not distinct from q.source_request_id and t.status='completed';

create function public.smq_track_completion_actor() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.completed_at is null then
    new.completed_by:=null;
  elsif tg_op='INSERT' then
    if auth.uid() is not null then new.completed_by:=public.current_display_name(); end if;
  elsif old.completed_at is null then
    if auth.uid() is not null then new.completed_by:=public.current_display_name(); end if;
  else
    -- Later edits cannot overwrite the identity of the original completer.
    new.completed_by:=old.completed_by;
  end if;
  return new;
end;$$;
revoke all on function public.smq_track_completion_actor() from public,anon,authenticated;
create trigger smq_track_completion_actor before insert or update on public.social_media_queue
  for each row execute function public.smq_track_completion_actor();
commit;
