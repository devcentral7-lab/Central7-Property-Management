-- Additive call -> appointment/inquiry -> offer -> advance/legal -> Won/Lost workflow.
begin;
alter table public.crm_clients add column call_type text not null default 'direct' check(call_type in ('direct','agent'));
alter table public.crm_calls add column call_type text not null default 'direct' check(call_type in ('direct','agent'));
alter table public.crm_cases add column call_type text not null default 'direct' check(call_type in ('direct','agent'));
alter table public.crm_cases add column origin text not null default 'inquiry' check(origin in ('inquiry','direct_appointment'));
alter table public.crm_cases drop constraint crm_cases_stage_check;
alter table public.crm_cases add constraint crm_cases_stage_check check(stage in ('call','inquiry','options','appointments','offer','legal','closed_won','closed_lost'));
alter table public.crm_appointments add column member_id uuid references public.profiles(id) on delete set null;
alter table public.crm_appointments add column member_name text;

create table public.crm_deals (
  case_id uuid primary key references public.crm_cases(id),
  appointment_id uuid not null unique references public.crm_appointments(id),
  currency text not null check(currency in ('LKR','USD')),
  buyer_offer numeric(16,2) not null check(buyer_offer>0),
  seller_expected numeric(16,2) not null check(seller_expected>0),
  settled_amount numeric(16,2) check(settled_amount>0),
  advance_amount numeric(16,2) check(advance_amount>0 and advance_amount<=settled_amount),
  advance_paid_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(accepted_at is null or (settled_amount is not null and advance_amount is not null and advance_paid_at is not null))
);
create table public.crm_legal_notes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.crm_cases(id),
  note text not null check(length(btrim(note)) between 1 and 8000),
  actor_name text not null,
  created_at timestamptz not null default now()
);
create index crm_legal_notes_case_date_idx on public.crm_legal_notes(case_id,created_at desc,id);
alter table public.crm_deals enable row level security;
alter table public.crm_legal_notes enable row level security;
revoke all on public.crm_deals,public.crm_legal_notes from public,anon,authenticated;
grant select on public.crm_deals,public.crm_legal_notes to authenticated;
grant all on public.crm_deals,public.crm_legal_notes to service_role;
create policy crm_admin_read on public.crm_deals for select to authenticated using(public.is_admin());
create policy crm_admin_read on public.crm_legal_notes for select to authenticated using(public.is_admin());

create function public.crm_inherit_call_type() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  select call_type into new.call_type from public.crm_clients where id=new.client_id;
  return new;
end;$$;
create trigger crm_z_case_call_type before insert on public.crm_cases for each row execute function public.crm_inherit_call_type();
create trigger crm_z_call_type before insert on public.crm_calls for each row execute function public.crm_inherit_call_type();
revoke all on function public.crm_inherit_call_type() from public,anon,authenticated;

alter function public.crm_contact_mutate(text,uuid,jsonb) rename to crm_contact_mutate_v0083;
revoke all on function public.crm_contact_mutate_v0083(text,uuid,jsonb) from public,anon,authenticated;
create function public.crm_contact_mutate(p_action text,p_id uuid default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare saved jsonb; caller public.crm_calls; person public.crm_clients; prop public.properties;
  case_key uuid; option_key uuid; member public.profiles; actor text; kind text;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if length(coalesce(p_data->>'notes',''))>8000 then raise exception 'Notes must be 8000 characters or fewer'; end if;
  select display_name into actor from public.profiles where id=auth.uid() and active;
  if p_data ? 'call_type' and (p_data->>'call_type' is null or p_data->>'call_type' not in ('direct','agent')) then raise exception 'Choose Direct call or Agent call'; end if;
  if p_action='book_appointment' then
    select * into caller from public.crm_calls where id=p_id;
    if caller.id is null then raise exception 'Call not found'; end if;
    select * into person from public.crm_clients where id=caller.client_id for update;
    select * into caller from public.crm_calls where id=p_id for update;
    if caller.status<>'completed' then raise exception 'Complete the call before booking an appointment'; end if;
    if caller.case_id is not null then raise exception 'This call already has a process. Open it to manage appointments.'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>caller.updated_at then raise exception 'This call changed. Refresh before saving.'; end if;
    select * into prop from public.properties where ref_no=upper(btrim(p_data->>'ref_no'));
    if prop.id is null then raise exception 'Choose a valid property reference'; end if;
    if prop.status::text<>'Active' then raise exception 'Choose an Active property'; end if;
    select * into member from public.profiles where id=nullif(p_data->>'member_id','')::uuid and active and role::text in ('Admin','User');
    if member.id is null then raise exception 'Choose an active staff member'; end if;
    if nullif(p_data->>'scheduled_at','') is null or not isfinite((p_data->>'scheduled_at')::timestamptz) then raise exception 'Choose the appointment date and time'; end if;
    insert into public.crm_cases(client_id,title,customer_name,phone,contact_source,initial_property_id,stage,origin,created_by,created_by_name)
    values(person.id,'Appointment for '||prop.ref_no,person.customer_name,person.phone,caller.contact_source,prop.id,'appointments','direct_appointment',auth.uid(),actor) returning id into case_key;
    insert into public.crm_options(case_id,kind,property_id,label,offered_at) values(case_key,'internal',prop.id,prop.ref_no,now()) returning id into option_key;
    perform public.crm_mutate('appointment',case_key,jsonb_build_object('option_id',option_key,'scheduled_at',p_data->>'scheduled_at','member_id',member.id,'status','scheduled','notes',coalesce(p_data->>'notes','')));
    update public.crm_calls set case_id=case_key where id=p_id;
    insert into public.crm_client_events(client_id,call_id,case_id,action,note,actor_name,details)
      values(person.id,p_id,case_key,'Call promoted to appointment',prop.ref_no,actor,jsonb_build_object('call_type',caller.call_type,'member_id',member.id,'scheduled_at',p_data->>'scheduled_at'));
    return jsonb_build_object('id',p_id,'client_id',person.id,'case_id',case_key);
  end if;
  if p_action='record_call' and p_id is not null then
    select * into person from public.crm_clients where id=p_id for update;
  elsif p_action='update_call' then
    select * into caller from public.crm_calls where id=p_id;
    select * into person from public.crm_clients where id=caller.client_id for update;
  end if;
  if person.id is not null and p_data ? 'call_type' and p_data->>'call_type'<>person.call_type then
    raise exception 'The call type must match the selected client or agent';
  end if;
  saved:=public.crm_contact_mutate_v0083(p_action,p_id,p_data);
  if p_action='record_call' and p_id is null then
    kind:=coalesce(p_data->>'call_type','direct');
    update public.crm_clients set call_type=kind where id=(saved->>'client_id')::uuid;
    update public.crm_calls set call_type=kind where id=(saved->>'id')::uuid;
    update public.crm_client_events set details=jsonb_set(details,'{after,call_type}',to_jsonb(kind))||jsonb_build_object('call_type',kind)
      where call_id=(saved->>'id')::uuid and action in ('Call recorded','Call scheduled');
  end if;
  return saved;
end;$$;
revoke all on function public.crm_contact_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_contact_mutate(text,uuid,jsonb) to authenticated;

alter function public.crm_mutate(text,uuid,jsonb) rename to crm_mutate_v0083;
revoke all on function public.crm_mutate_v0083(text,uuid,jsonb) from public,anon,authenticated;
create function public.crm_mutate(p_action text,p_case_id uuid default null,p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.crm_cases; a public.crm_appointments; deal public.crm_deals; member public.profiles;
  actor text; event_name text; old_deal jsonb; result uuid; amount numeric; expected numeric; settled numeric; advance numeric; currency_value text; before_appointments uuid[];
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if length(coalesce(p_data->>'reason',''))>8000 then raise exception 'Completion notes must be 8000 characters or fewer'; end if;
  select display_name into actor from public.profiles where id=auth.uid() and active;
  if p_action='create' then return public.crm_mutate_v0083(p_action,p_case_id,p_data); end if;
  select * into c from public.crm_cases where id=p_case_id;
  if c.id is null then raise exception 'Process not found'; end if;
  perform 1 from public.crm_clients where id=c.client_id for update;
  select * into c from public.crm_cases where id=p_case_id for update;
  if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>c.updated_at then raise exception 'This record changed. Refresh before saving.'; end if;
  select * into deal from public.crm_deals where case_id=c.id;
  if p_action in ('offer','accept_offer','legal_note','mark_won') then
    if c.closed_at is not null then raise exception 'Reopen this process before making changes'; end if;
    old_deal:=coalesce(to_jsonb(deal),'{}');
    if p_action='offer' then
      if c.stage='legal' then raise exception 'The offer is already accepted'; end if;
      select * into a from public.crm_appointments where id=nullif(p_data->>'appointment_id','')::uuid and case_id=c.id;
      if a.id is null or a.status<>'completed' then raise exception 'Choose a completed appointment before creating an offer'; end if;
      if deal.case_id is not null and deal.appointment_id<>a.id then raise exception 'This process already has an offer for another appointment'; end if;
      amount:=nullif(p_data->>'buyer_offer','')::numeric; expected:=nullif(p_data->>'seller_expected','')::numeric; settled:=nullif(p_data->>'settled_amount','')::numeric;
      if amount is null or expected is null or amount<=0 or expected<=0 or amount>99999999999999 or expected>99999999999999 or amount::text in ('NaN','Infinity') or expected::text in ('NaN','Infinity') then raise exception 'Enter valid positive offer and expected amounts'; end if;
      if settled is not null and (settled<=0 or settled>99999999999999 or settled::text in ('NaN','Infinity')) then raise exception 'Enter a valid settled amount'; end if;
      currency_value:=coalesce(p_data->>'currency','LKR');
      if currency_value not in ('LKR','USD') then raise exception 'Choose LKR or USD'; end if;
      insert into public.crm_deals(case_id,appointment_id,currency,buyer_offer,seller_expected,settled_amount)
        values(c.id,a.id,currency_value,amount,expected,settled)
        on conflict(case_id) do update set buyer_offer=excluded.buyer_offer,seller_expected=excluded.seller_expected,settled_amount=excluded.settled_amount,currency=excluded.currency,updated_at=clock_timestamp();
      update public.crm_cases set stage='offer' where id=c.id;
      event_name:='Offer saved';
    elsif p_action='accept_offer' then
      if c.stage<>'offer' or deal.case_id is null then raise exception 'Save an offer before recording an advance'; end if;
      settled:=nullif(p_data->>'settled_amount','')::numeric; advance:=nullif(p_data->>'advance_amount','')::numeric;
      if settled is null or advance is null or settled<=0 or advance<=0 or advance>settled or settled>99999999999999 or settled::text in ('NaN','Infinity') or advance::text in ('NaN','Infinity') then raise exception 'Enter valid settled and advance amounts; advance cannot exceed settlement'; end if;
      if nullif(p_data->>'advance_paid_at','') is null or not isfinite((p_data->>'advance_paid_at')::timestamptz) or (p_data->>'advance_paid_at')::timestamptz>now()+interval '1 minute' then raise exception 'Enter the date and time the advance was paid'; end if;
      update public.crm_deals set settled_amount=settled,advance_amount=advance,advance_paid_at=(p_data->>'advance_paid_at')::timestamptz,accepted_at=clock_timestamp(),updated_at=clock_timestamp() where case_id=c.id;
      update public.crm_cases set stage='legal' where id=c.id;
      event_name:='Advance recorded; legal process started';
    elsif p_action='legal_note' then
      if c.stage<>'legal' then raise exception 'Start the legal process before adding legal notes'; end if;
      if nullif(btrim(p_data->>'note'),'') is null or length(p_data->>'note')>8000 then raise exception 'Enter a legal note of up to 8000 characters'; end if;
      insert into public.crm_legal_notes(case_id,note,actor_name) values(c.id,btrim(p_data->>'note'),actor);
      event_name:='Legal note added';
    else
      if c.stage<>'legal' or deal.accepted_at is null then raise exception 'Record the accepted offer and advance before marking the sale Won'; end if;
      if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Add sale completion notes'; end if;
      if exists(select 1 from public.crm_appointments where case_id=c.id and status='scheduled') or exists(select 1 from public.crm_calls where case_id=c.id and status='scheduled') then raise exception 'Complete or cancel outstanding appointments and calls before marking Won'; end if;
      update public.crm_cases set stage='closed_won',inquiry_status='Closed',closed_at=clock_timestamp(),closure_reason=btrim(p_data->>'reason'),next_follow_up_at=null where id=c.id;
      event_name:='Sale completed; Won';
    end if;
    update public.crm_cases set updated_at=clock_timestamp() where id=c.id;
    insert into public.crm_events(case_id,action,note,actor_name,details)
      values(c.id,event_name,coalesce(p_data->>'note',p_data->>'reason',''),actor,jsonb_build_object('before',old_deal,'after',(select to_jsonb(d) from public.crm_deals d where d.case_id=c.id)));
    return c.id;
  end if;
  -- Older screens and direct RPCs cannot bypass the new sale-completion gate.
  if (p_action='close' or p_action='inquiry_status') and p_data->>'stage'='closed_won' then raise exception 'Complete the sale from the Legal section to mark Won'; end if;
  if p_action in ('promote','inquiry','outside','option','remove_option') and c.stage in ('offer','legal') then raise exception 'Finish the active offer before changing property options'; end if;
  if p_action='appointment' then
    if nullif(p_data->>'scheduled_at','') is null or not isfinite((p_data->>'scheduled_at')::timestamptz) then raise exception 'Choose the appointment date and time'; end if;
    if length(coalesce(p_data->>'notes',''))>8000 or length(coalesce(p_data->>'feedback',''))>8000 then raise exception 'Appointment notes must be 8000 characters or fewer'; end if;
    select * into member from public.profiles where id=nullif(p_data->>'member_id','')::uuid and active and role::text in ('Admin','User');
    if member.id is null then raise exception 'Choose an active staff member'; end if;
    if deal.case_id is not null and deal.appointment_id=nullif(p_data->>'id','')::uuid and p_data->>'status'<>'completed' then raise exception 'An appointment with an offer must remain completed'; end if;
    select coalesce(array_agg(id),'{}') into before_appointments from public.crm_appointments where case_id=c.id;
    result:=public.crm_mutate_v0083(p_action,p_case_id,p_data);
    -- The case lock serializes insertion; compare ids rather than timestamp ties.
    if nullif(p_data->>'id','') is null then
      select * into strict a from public.crm_appointments where case_id=c.id and not(id=any(before_appointments));
    else select * into a from public.crm_appointments where id=(p_data->>'id')::uuid and case_id=c.id; end if;
    update public.crm_appointments set member_id=member.id,member_name=member.display_name where id=a.id;
    if c.stage in ('offer','legal') then update public.crm_cases set stage=c.stage where id=c.id; end if;
    insert into public.crm_events(case_id,action,note,actor_name,details) values(c.id,'Appointment member assigned',member.display_name,actor,jsonb_build_object('appointment_id',a.id,'member_id',member.id,'member_name',member.display_name));
    return result;
  end if;
  result:=public.crm_mutate_v0083(p_action,p_case_id,p_data);
  if p_action='promote' then update public.crm_cases set origin='inquiry' where id=c.id; end if;
  if (p_action='reopen' or (p_action='inquiry_status' and p_data->>'inquiry_status' in ('Active','On Hold'))) and deal.case_id is not null then
    update public.crm_cases set stage=case when deal.accepted_at is not null then 'legal' else 'offer' end where id=c.id;
  end if;
  return result;
end;$$;
revoke all on function public.crm_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_mutate(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
