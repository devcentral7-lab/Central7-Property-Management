-- Each request keeps its own task, including when a newer request replaces a
-- property's queue item. Staff can read their own tasks; lifecycle writes are
-- made by the existing request, approval, resolution and queue workflows.
begin;
create table public.change_request_tasks (
  id uuid primary key default gen_random_uuid(),
  request_event_id uuid unique references public.property_status_events(id) on delete set null,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  property_id uuid references public.properties(id) on delete set null,
  ref_no text not null,
  request_action text not null,
  request_notes text,
  status text not null default 'pending' check (status in ('pending','in_progress','completed','declined','superseded')),
  status_note text,
  queue_id uuid,
  queue_request_id uuid,
  platforms text[] not null default '{}',
  platforms_done text[] not null default '{}',
  started_at timestamptz,
  started_by_name text,
  updated_by_name text,
  completed_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create index change_request_tasks_requester_date_idx on public.change_request_tasks(requester_id,created_at desc);
create index change_request_tasks_queue_idx on public.change_request_tasks(queue_id,queue_request_id);
create index change_request_tasks_ref_idx on public.change_request_tasks(ref_no,request_action,created_at desc);
alter table public.change_request_tasks enable row level security;
revoke all on public.change_request_tasks from public,anon,authenticated;
grant select on public.change_request_tasks to authenticated;
grant all on public.change_request_tasks to service_role;
create policy change_request_tasks_read_own on public.change_request_tasks for select to authenticated
  using (public.is_staff() and (requester_id=auth.uid() or public.is_admin()));

alter table public.social_media_queue add column source_request_id uuid references public.property_status_events(id) on delete set null;

create function public.track_property_change_request() returns trigger
language plpgsql security definer set search_path=public as $$
declare v_requester uuid; v_queue public.social_media_queue%rowtype;
begin
  if new.action::text not in ('Publish','New Ad Published','Republish','Data Change','Drop','Lost','Hold','Closed','Obsolete','Do Not Publish') then return new; end if;
  v_requester:=new.actor_id;
  if v_requester is null then select id into v_requester from public.profiles where display_name=new.actor_name; end if;
  if v_requester is null then return new; end if;
  insert into public.change_request_tasks(request_event_id,requester_id,property_id,ref_no,request_action,request_notes,platforms,created_at,status_note)
  values(new.id,v_requester,new.property_id,new.ref_no,new.action::text,new.comment,new.requested_platforms::text[],new.occurred_at,'Awaiting handling')
  on conflict(request_event_id) do nothing;
  if tg_op='UPDATE' and new.resolved_at is distinct from old.resolved_at then
    if new.resolved_at is null then
      update public.change_request_tasks set status='pending',status_note='Awaiting handling',completed_at=null,
        queue_id=null,queue_request_id=null,updated_at=now() where request_event_id=new.id;
    else
      select * into v_queue from public.social_media_queue where ref_no=new.ref_no and completed_at is null
        and approved_action in ('Publish','New Ad Published','Republish','Data Change');
      if found then
        update public.change_request_tasks set status=case when v_queue.approved_at is null then 'pending' else 'in_progress' end,
          queue_id=v_queue.id,queue_request_id=v_queue.source_request_id,platforms=v_queue.requested_platforms::text[],
          started_at=coalesce(started_at,new.resolved_at),started_by_name=coalesce(started_by_name,new.resolved_by),
          completed_at=null,status_note=coalesce(new.resolution_note,'Waiting for social media updates'),updated_by_name=new.resolved_by,updated_at=now()
        where request_event_id=new.id;
      else
        update public.change_request_tasks set status='completed',completed_at=new.resolved_at,
          status_note=coalesce(new.resolution_note,'Changes completed'),updated_by_name=new.resolved_by,updated_at=now() where request_event_id=new.id;
      end if;
    end if;
  end if;
  return new;
end;$$;
revoke all on function public.track_property_change_request() from public,anon,authenticated;
create trigger track_property_change_request after insert or update of resolved_at on public.property_status_events
  for each row execute function public.track_property_change_request();

create function public.link_queue_change_request() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_op='UPDATE' and auth.uid() is not null and not public.is_admin()
    and new.source_request_id is distinct from old.source_request_id then
    raise exception 'Only Admin can relink queue requests';
  end if;
  if tg_op='UPDATE' and new.approved_action is distinct from old.approved_action
    and new.source_request_id is not distinct from old.source_request_id then new.source_request_id:=null; end if;
  if new.source_request_id is null then
    select id into new.source_request_id from public.property_status_events
    where ref_no=new.ref_no and action::text=new.approved_action and occurred_at<=new.updated_at
    order by occurred_at desc,id desc limit 1;
  end if;
  if new.source_request_id is not null and not exists(select 1 from public.property_status_events where id=new.source_request_id and ref_no=new.ref_no) then
    raise exception 'The request does not belong to this property';
  end if;
  return new;
end;$$;
revoke all on function public.link_queue_change_request() from public,anon,authenticated;
create trigger a_link_queue_change_request before insert or update on public.social_media_queue
  for each row execute function public.link_queue_change_request();

create function public.sync_queue_change_tasks() returns trigger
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
    else 'Approved; waiting for platform updates' end;
  update public.change_request_tasks set status=v_state,status_note=v_note,platforms=new.requested_platforms::text[],platforms_done=v_done,
    started_at=case when new.approved_at is not null then coalesce(started_at,new.approved_at) else started_at end,
    started_by_name=coalesce(started_by_name,new.approved_by),updated_by_name=new.approved_by,completed_at=new.completed_at,updated_at=now()
    where queue_id=new.id and queue_request_id is not distinct from new.source_request_id and status<>'declined';
  return new;
end;$$;
revoke all on function public.sync_queue_change_tasks() from public,anon,authenticated;
create trigger sync_queue_change_tasks after insert or update or delete on public.social_media_queue
  for each row execute function public.sync_queue_change_tasks();

create function public.decline_linked_change_tasks() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  update public.change_request_tasks set status='declined',status_note=coalesce(new.reason,'No reason provided'),updated_at=new.occurred_at,
    updated_by_name=new.declined_by_name,completed_at=null
    where queue_id=new.queue_id and status in ('pending','in_progress');
  if not found then
    insert into public.change_request_tasks(id,requester_id,ref_no,request_action,status,status_note,queue_id,created_at,updated_at,updated_by_name)
    values(new.id,new.recipient_id,new.ref_no,new.request_action,'declined',coalesce(new.reason,'No reason provided'),new.queue_id,new.occurred_at,new.occurred_at,new.declined_by_name);
  end if;
  return new;
end;$$;
revoke all on function public.decline_linked_change_tasks() from public,anon,authenticated;
create trigger decline_linked_change_tasks after insert on public.declined_requests
  for each row execute function public.decline_linked_change_tasks();

create function public.start_change_request_task(p_event_id uuid) returns void
language plpgsql security definer set search_path=public as $$
declare v_task public.change_request_tasks%rowtype;
begin
  if not public.is_admin() then raise exception 'Only Admin can start change request tasks'; end if;
  update public.change_request_tasks set status='in_progress',status_note='An admin is working on this request',
    started_at=now(),started_by_name=public.current_display_name(),updated_by_name=public.current_display_name(),updated_at=now()
  where request_event_id=p_event_id and request_action='Data Change' and status='pending' returning * into v_task;
  if not found then raise exception 'This task is no longer pending'; end if;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
  values('property','task_started',auth.uid(),public.current_display_name(),'staff','property',v_task.property_id::text,v_task.ref_no,
    'Started Data Change request for '||v_task.ref_no,jsonb_build_object('request_event_id',p_event_id));
end;$$;
revoke all on function public.start_change_request_task(uuid) from public,anon,authenticated;
grant execute on function public.start_change_request_task(uuid) to authenticated;

-- Prefer the exact source request when routing a decline notification.
create or replace function public.decline_social_queue_request(p_id uuid,p_stage text,p_expected_updated_at timestamptz,p_reason text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_row public.social_media_queue%rowtype; v_recipient uuid; v_name text; v_admin text;
  v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
begin
  if not public.is_admin() then raise exception 'Only Admin can decline social media queue items'; end if;
  if p_stage is null or p_stage not in ('pending','approved') then raise exception 'Invalid queue stage'; end if;
  if char_length(v_reason)>500 then raise exception 'Keep the decline reason within 500 characters'; end if;
  select * into v_row from public.social_media_queue where id=p_id for update;
  if not found then raise exception 'This request was already removed'; end if;
  if v_row.updated_at is distinct from p_expected_updated_at then raise exception 'This request changed. Refresh the queue and try again'; end if;
  if v_row.completed_at is not null then raise exception 'Completed requests cannot be declined'; end if;
  if p_stage='pending' and v_row.approved_at is not null then raise exception 'This request was already approved'; end if;
  if p_stage='approved' and v_row.approved_at is null then raise exception 'This request is awaiting approval'; end if;
  if coalesce(v_row.platform_dates,'{}'::jsonb)<>'{}'::jsonb then raise exception 'This request has posted platforms and cannot be declined'; end if;
  select requester_id into v_recipient from public.change_request_tasks where request_event_id=v_row.source_request_id;
  if v_recipient is null then
    select actor_id,actor_name into v_recipient,v_name from public.property_status_events
      where ref_no=v_row.ref_no and action::text=v_row.approved_action and occurred_at<=v_row.updated_at order by occurred_at desc,id desc limit 1;
    if not found then select created_by,created_by_name into v_recipient,v_name from public.properties where id=v_row.property_id; end if;
    if v_recipient is null then select id into v_recipient from public.profiles where display_name=v_name; end if;
  end if;
  v_admin:=public.current_display_name();
  if v_recipient is not null then
    insert into public.declined_requests(recipient_id,queue_id,ref_no,request_action,reason,declined_by_name)
      values(v_recipient,v_row.id,v_row.ref_no,coalesce(v_row.approved_action,'social media'),v_reason,v_admin);
  end if;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
  values('queue','decline',auth.uid(),v_admin,'staff','property',v_row.id::text,v_row.ref_no,
    'Declined '||coalesce(v_row.approved_action,'social media')||' request for '||v_row.ref_no,
    jsonb_build_object('reason',v_reason,'platforms',v_row.requested_platforms,'queue_action',v_row.approved_action,'approved_at',v_row.approved_at,'requester_id',v_recipient));
  delete from public.social_media_queue where id=v_row.id;
end;$$;

-- Keep existing requests visible as well. Use recorded completion/decline facts;
-- never identify the requester by the current property's owner.
insert into public.change_request_tasks(request_event_id,requester_id,property_id,ref_no,request_action,request_notes,platforms,created_at,status,status_note,completed_at)
select e.id,coalesce(e.actor_id,p.id),e.property_id,e.ref_no,e.action::text,e.comment,e.requested_platforms::text[],e.occurred_at,
  case when e.action::text='Data Change' and e.resolved_at is not null then 'completed' else 'pending' end,
  case when e.resolved_at is not null then coalesce(e.resolution_note,'Changes completed') else 'Awaiting handling' end,e.resolved_at
from public.property_status_events e left join public.profiles p on p.display_name=e.actor_name
where e.action::text in ('Publish','New Ad Published','Republish','Data Change','Drop','Lost','Hold','Closed','Obsolete','Do Not Publish')
  and coalesce(e.actor_id,p.id) is not null;

update public.change_request_tasks t set status='superseded',status_note='Replaced by a newer request'
where t.request_action<>'Data Change' and t.status='pending' and exists(
  select 1 from public.change_request_tasks n where n.ref_no=t.ref_no and n.request_action<>'Data Change' and n.created_at>t.created_at);
update public.change_request_tasks t set status='completed',completed_at=a.occurred_at,status_note='Platform work completed'
from public.audit_log a where a.category='queue' and a.action='publish' and a.subject_label=t.ref_no and a.occurred_at>=t.created_at
  and coalesce(a.details->>'queue_action','Publish')=t.request_action
  and not exists(select 1 from public.change_request_tasks n where n.ref_no=t.ref_no and n.request_action=t.request_action and n.created_at>t.created_at and n.created_at<=a.occurred_at);

-- Reconcile the current queue with its exact source and any resolved data changes
-- waiting for that same social media work to finish.
update public.social_media_queue q set source_request_id=(
  select e.id from public.property_status_events e where e.ref_no=q.ref_no and e.action::text=q.approved_action
    and e.occurred_at<=q.updated_at order by e.occurred_at desc,e.id desc limit 1);
update public.change_request_tasks t set queue_id=q.id,queue_request_id=q.source_request_id,status=case when q.approved_at is null then 'pending' else 'in_progress' end,
  completed_at=null,status_note='Waiting for social media updates'
from public.social_media_queue q join public.property_status_events e on e.ref_no=q.ref_no
where t.request_event_id=e.id and e.action::text='Data Change' and e.resolved_at is not null and q.completed_at is null
  and q.approved_action in ('Publish','Republish','New Ad Published','Data Change')
  and e.resolved_at>=coalesce((select occurred_at from public.property_status_events where id=q.source_request_id),q.updated_at);

update public.change_request_tasks t set status='completed',completed_at=t.created_at,
  status_note='Property status updated; no outstanding social media work'
where t.status='pending' and t.request_action in ('Drop','Lost','Hold','Closed','Obsolete')
  and not exists(select 1 from public.social_media_queue q where q.source_request_id=t.request_event_id);

update public.change_request_tasks t set status='declined',status_note=coalesce(nullif(a.details->>'reason',''),'No reason provided'),
  updated_at=a.occurred_at,updated_by_name=a.actor_name,completed_at=null
from public.audit_log a where a.category='queue' and a.action='decline' and a.subject_label=t.ref_no and a.occurred_at>=t.created_at
  and (a.details->>'queue_action'=t.request_action or a.summary='Declined '||t.request_action||' request for '||t.ref_no)
  and not exists(select 1 from public.change_request_tasks n where n.ref_no=t.ref_no and n.request_action=t.request_action and n.created_at>t.created_at and n.created_at<=a.occurred_at);

update public.change_request_tasks t set status='declined',status_note=coalesce(d.reason,'No reason provided'),updated_at=d.occurred_at,updated_by_name=d.declined_by_name,completed_at=null
from public.declined_requests d where d.recipient_id=t.requester_id and d.ref_no=t.ref_no and d.request_action=t.request_action and d.occurred_at>=t.created_at
  and not exists(select 1 from public.change_request_tasks n where n.ref_no=t.ref_no and n.request_action=t.request_action and n.created_at>t.created_at and n.created_at<=d.occurred_at);

insert into public.change_request_tasks(id,requester_id,ref_no,request_action,status,status_note,queue_id,created_at,updated_at,updated_by_name)
select d.id,d.recipient_id,d.ref_no,d.request_action,'declined',coalesce(d.reason,'No reason provided'),d.queue_id,d.occurred_at,d.occurred_at,d.declined_by_name
from public.declined_requests d where not exists(select 1 from public.change_request_tasks t
  where t.requester_id=d.recipient_id and t.ref_no=d.ref_no and t.request_action=d.request_action and t.status='declined' and t.updated_at=d.occurred_at);

notify pgrst,'reload schema';
commit;
