-- Missing legacy workflow information must be actionable without fabricated evidence.
begin;
create table public.legacy_work_reviews(
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.property_status_events(id),
  ref_no text not null,
  reason text not null,
  status text not null default 'pending' check(status in ('pending','routed','completed','dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,reviewed_by uuid references public.profiles(id),review_note text
);
alter table public.legacy_work_reviews enable row level security;
revoke all on public.legacy_work_reviews from public,anon,authenticated;
grant select on public.legacy_work_reviews to authenticated;
grant all on public.legacy_work_reviews to service_role;
create policy legacy_work_reviews_admin_read on public.legacy_work_reviews for select to authenticated using(public.is_admin());

create function public.review_legacy_work(p_id uuid,p_action text,p_platforms text[],p_note text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare review public.legacy_work_reviews; event public.property_status_events; prop public.properties;
  platforms public.social_platform[]; actor text; active_queue public.social_media_queue;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if length(btrim(coalesce(p_note,'')))<10 or length(p_note)>2000 then raise exception 'Add a review note of 10 to 2000 characters explaining the evidence'; end if;
  if p_action is null or p_action not in ('route','complete_boost','dismiss') then raise exception 'Choose a review action'; end if;
  select * into review from public.legacy_work_reviews where id=p_id for update;
  if not found then raise exception 'Review not found'; end if;
  if review.status<>'pending' then raise exception 'This review has already been handled'; end if;
  select * into event from public.property_status_events where id=review.event_id for update;
  select * into prop from public.properties where id=event.property_id for update;
  if prop.id is null or prop.ref_no<>event.ref_no then raise exception 'Property identity changed'; end if;
  if event.resolved_at is not null or event.boost_completed then raise exception 'The original request has already been handled'; end if;
  actor:=public.current_display_name();
  if p_action='route' then
    if event.action::text not in ('Publish','New Ad Published','Republish','Lost','Drop','Closed') then raise exception 'This request cannot be routed to platform work'; end if;
    if event.action::text in ('Publish','New Ad Published','Republish') and (prop.status::text<>'Active' or prop.do_not_publish) then raise exception 'Only active properties allowed for publication can be published'; end if;
    if event.action::text in ('Lost','Drop','Closed') and prop.status::text='Active' then raise exception 'This property is active; review the outdated removal request before proceeding'; end if;
    if coalesce(cardinality(p_platforms),0)=0 or cardinality(p_platforms)>5 then raise exception 'Select the platforms confirmed for this request'; end if;
    if exists(select 1 from unnest(p_platforms) p where p is null or p not in ('Ikman','LPW','Facebook','Instagram','Website')) then raise exception 'Invalid platform'; end if;
    select array_agg(distinct p::public.social_platform) into platforms from unnest(p_platforms) p;
    select * into active_queue from public.social_media_queue where ref_no=event.ref_no for update;
    if found then raise exception 'This property already has a queue record; review its work before routing'; end if;
    if exists(select 1 from public.property_status_events e where e.ref_no=event.ref_no and e.occurred_at>event.occurred_at
      and e.action::text in ('Publish','Republish','New Ad Published','Lost','Drop','Closed')) then raise exception 'A newer request exists; review before routing'; end if;
    -- Same event/task identity; request time remains historical, approval time is never invented.
    update public.change_request_tasks set status='pending',status_note='Legacy request restored for review',completed_at=null,updated_at=now()
      where request_event_id=event.id;
    update public.property_status_events set requested_platforms=platforms where id=event.id;
    insert into public.social_media_queue(ref_no,property_id,approved_action,requested_platforms,source_request_id,comment,created_at)
      values(event.ref_no,prop.id,event.action::text,platforms,event.id,p_note,now());
    -- Lost/Drop/Closed are approved automatically by the existing routing trigger.
    update public.legacy_work_reviews set status='routed' where id=p_id;
  elsif p_action='complete_boost' then
    if event.action::text<>'Boost Request' then raise exception 'Only boost requests use this action'; end if;
    if prop.status::text<>'Active' or prop.do_not_publish then raise exception 'This listing is not eligible for a boost; close it with an explanation instead'; end if;
    update public.property_status_events set boost_completed=true,resolved_at=now(),resolved_by=actor,resolution_note=p_note where id=event.id;
    insert into public.property_status_events(property_id,ref_no,actor_id,actor_name,action,comment,requested_platforms,assigned_to)
      values(prop.id,event.ref_no,auth.uid(),actor,'Boost Completed',p_note,event.requested_platforms,event.assigned_to);
    update public.change_request_tasks set status='completed',completed_at=now(),status_note=p_note,updated_at=now(),updated_by_name=actor where request_event_id=event.id;
    update public.legacy_work_reviews set status='completed' where id=p_id;
  else
    update public.property_status_events set resolved_at=now(),resolved_by=actor,resolution_note='Closed after review: '||p_note where id=event.id;
    -- Closing outdated work is not proof of publication or completion.
    update public.change_request_tasks set status='superseded',status_note='Closed after review: '||p_note,
      completed_at=null,updated_at=now(),updated_by_name=actor where request_event_id=event.id;
    update public.legacy_work_reviews set status='dismissed' where id=p_id;
  end if;
  update public.legacy_work_reviews set reviewed_at=now(),reviewed_by=auth.uid(),review_note=p_note where id=p_id;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
    values('queue','legacy_work_review',auth.uid(),actor,'staff','property',prop.id::text,event.ref_no,
      'Reviewed legacy '||event.action::text||' request: '||p_action,
      jsonb_build_object('event_id',event.id,'review_id',p_id,'action',p_action,'platforms',p_platforms,'note',p_note));
end;$$;
revoke all on function public.review_legacy_work(uuid,text,text[],text) from public,anon;
grant execute on function public.review_legacy_work(uuid,text,text[],text) to authenticated;

-- Confirmed exclusions affect this application only. No shared Drive permission/file mutation.
create table public.property_media_exclusions(
  property_id uuid not null references public.properties(id) on delete cascade,
  drive_file_id text not null,reason text not null,created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),primary key(property_id,drive_file_id)
);
alter table public.property_media_exclusions enable row level security;
revoke all on public.property_media_exclusions from public,anon,authenticated;
grant all on public.property_media_exclusions to service_role;
create function public.property_hidden_media(p_ref text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(jsonb_agg(e.drive_file_id),'[]') from public.property_media_exclusions e
    join public.properties p on p.id=e.property_id where p.ref_no=upper(btrim(p_ref));
$$;
revoke all on function public.property_hidden_media(text) from public,anon,authenticated;
grant execute on function public.property_hidden_media(text) to service_role;

notify pgrst,'reload schema';
commit;
