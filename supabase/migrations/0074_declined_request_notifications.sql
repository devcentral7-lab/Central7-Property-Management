-- Save the requester-facing decline and property history in the same transaction
-- that removes the queue item. Recipients can only read their own dashboard updates.
begin;

create table public.declined_requests (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  queue_id uuid not null unique,
  ref_no text not null,
  request_action text not null,
  reason text check (char_length(reason) <= 500),
  declined_by_name text not null,
  occurred_at timestamptz not null default now()
);
create index declined_requests_recipient_date_idx
  on public.declined_requests(recipient_id, occurred_at desc);
alter table public.declined_requests enable row level security;
revoke all on public.declined_requests from public, anon, authenticated;
grant select on public.declined_requests to authenticated;
grant all on public.declined_requests to service_role;
create policy declined_requests_select_own on public.declined_requests
  for select to authenticated
  using (recipient_id = auth.uid() and public.is_staff());

create function public.decline_social_queue_request(
  p_id uuid,
  p_stage text,
  p_expected_updated_at timestamptz,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.social_media_queue%rowtype;
  v_recipient uuid;
  v_requester_name text;
  v_admin_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_action text;
begin
  if not public.is_admin() then
    raise exception 'Only Admin can decline social media queue items';
  end if;
  if p_stage is null or p_stage not in ('pending', 'approved') then
    raise exception 'Invalid queue stage';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the decline reason within 500 characters';
  end if;
  select display_name into v_admin_name from public.profiles where id = auth.uid();
  select * into v_row from public.social_media_queue where id = p_id for update;
  if not found then raise exception 'This request was already removed'; end if;
  if v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'This request changed. Refresh the queue and try again';
  end if;
  if v_row.completed_at is not null then raise exception 'Completed requests cannot be declined'; end if;
  if p_stage = 'pending' and v_row.approved_at is not null then raise exception 'This request was already approved'; end if;
  if p_stage = 'approved' and v_row.approved_at is null then raise exception 'This request is awaiting approval'; end if;
  if coalesce(v_row.platform_dates, '{}'::jsonb) <> '{}'::jsonb then
    raise exception 'This request has posted platforms and cannot be declined';
  end if;

  v_action := coalesce(v_row.approved_action, 'social media');
  -- Match the action and the queue snapshot, rather than an unrelated later edit
  -- on the same property. The requester may differ from the property's creator.
  select actor_id, actor_name into v_recipient, v_requester_name
  from public.property_status_events
  where ref_no = v_row.ref_no and action::text = v_row.approved_action
    and occurred_at <= v_row.updated_at
  order by occurred_at desc, id desc limit 1;
  if not found then
    select created_by, created_by_name into v_recipient, v_requester_name
    from public.properties where id = v_row.property_id;
  end if;
  -- Imported requests may have only a name. Never guess between duplicate names.
  if v_recipient is null and v_requester_name is not null then
    select (array_agg(id))[1] into v_recipient from public.profiles
    where display_name = v_requester_name having count(*) = 1;
  end if;

  if v_recipient is not null then
    insert into public.declined_requests
      (recipient_id, queue_id, ref_no, request_action, reason, declined_by_name)
    values (v_recipient, v_row.id, v_row.ref_no, v_action, v_reason, v_admin_name);
  end if;
  insert into public.audit_log
    (category, action, actor_id, actor_name, actor_kind, subject_type, subject_id, subject_label, summary, details)
  values
    ('queue', 'decline', auth.uid(), v_admin_name, 'staff', 'property', v_row.id::text, v_row.ref_no,
     'Declined ' || v_action || ' request for ' || v_row.ref_no,
     jsonb_build_object('reason', v_reason, 'platforms', v_row.requested_platforms,
       'queue_action', v_row.approved_action, 'approved_at', v_row.approved_at, 'requester_id', v_recipient));
  delete from public.social_media_queue where id = v_row.id;
end;
$$;
revoke all on function public.decline_social_queue_request(uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.decline_social_queue_request(uuid, text, timestamptz, text) to authenticated;

notify pgrst, 'reload schema';
commit;
