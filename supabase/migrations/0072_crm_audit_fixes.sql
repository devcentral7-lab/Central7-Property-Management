-- CRM correctness, call maintenance and complete Admin history. Preserve existing records.
begin;

create function public.crm_phone_key(value text) returns text
language sql immutable strict set search_path=public,pg_temp as $$
  select case when digits ~ '^0[0-9]{9}$' then '94'||substr(digits,2)
    when digits ~ '^00[0-9]+$' then substr(digits,3) else digits end
  from (select regexp_replace(value,'[^0-9]','','g') digits) normalized
$$;
alter table public.crm_clients add column phone_key text generated always as (public.crm_phone_key(phone)) stored;
alter table public.crm_cases add column phone_key text generated always as (public.crm_phone_key(phone)) stored;
create index crm_clients_phone_key_idx on public.crm_clients(phone_key);
create index crm_cases_phone_key_idx on public.crm_cases(phone_key);

-- Historical duplicates remain separate. Prevent new duplicates through every write path.
create function public.crm_check_phone() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare normalized text := public.crm_phone_key(new.phone); begin
  if length(normalized)<7 then raise exception 'Enter a valid customer phone number'; end if;
  if tg_op='UPDATE' and normalized=public.crm_phone_key(old.phone) then return new; end if;
  perform pg_advisory_xact_lock(hashtext(normalized));
  if exists(select 1 from public.crm_clients where phone_key=normalized and id<>new.id) then
    raise exception 'This phone number already belongs to a client. Choose Existing Client.';
  end if;
  return new;
end $$;
create trigger crm_clients_check_phone before insert or update of phone on public.crm_clients for each row execute function public.crm_check_phone();
revoke all on function public.crm_check_phone() from public,anon,authenticated;

alter table public.crm_calls add column updated_at timestamptz not null default now();
create function public.crm_touch_call() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin new.updated_at:=clock_timestamp(); return new; end $$;
create trigger crm_calls_touch before update on public.crm_calls for each row execute function public.crm_touch_call();
revoke all on function public.crm_touch_call() from public,anon,authenticated;

alter table public.crm_client_events add column details jsonb not null default '{}';
create index crm_client_events_history_idx on public.crm_client_events(client_id,occurred_at desc,id desc);
create index crm_events_history_idx on public.crm_events(case_id,occurred_at desc,id desc);
create function public.crm_log_client_edit() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare before_values jsonb; after_values jsonb; actor text; begin
  before_values:=jsonb_build_object('customer_name',old.customer_name,'phone',old.phone,'contact_source',old.contact_source,'remarks',old.remarks,'feedback',old.feedback);
  after_values:=jsonb_build_object('customer_name',new.customer_name,'phone',new.phone,'contact_source',new.contact_source,'remarks',new.remarks,'feedback',new.feedback);
  if before_values is distinct from after_values then
    select display_name into actor from public.profiles where id=auth.uid();
    insert into public.crm_client_events(client_id,action,actor_name,details)
    values(new.id,'Client details updated',coalesce(actor,'System'),jsonb_build_object('before',before_values,'after',after_values));
  end if;
  return new;
end $$;
create trigger crm_clients_history after update on public.crm_clients for each row execute function public.crm_log_client_edit();
revoke all on function public.crm_log_client_edit() from public,anon,authenticated;

create or replace function public.crm_contact_mutate(p_action text,p_id uuid default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  actor public.profiles; client public.crm_clients; call_record public.crm_calls; inquiry public.crm_cases; prop public.properties;
  client_key uuid; call_key uuid; inquiry_key uuid; status_value text; source_value text; event_label text;
  before_values jsonb:='{}'; after_values jsonb:='{}';
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  select * into strict actor from public.profiles where id=auth.uid() and active;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if length(coalesce(p_data->>'call_notes',''))>8000 then raise exception 'Call notes are too long'; end if;
  if p_action in ('record_call','update_call') then
    if p_data ? 'direction' and p_data->>'direction' not in ('incoming','outgoing') then raise exception 'Choose a call direction'; end if;
    if p_data ? 'ref_no' and nullif(btrim(p_data->>'ref_no'),'') is not null then
      select * into prop from public.properties where ref_no=upper(btrim(p_data->>'ref_no'));
      if prop.id is null then raise exception 'Property reference not found'; end if;
    end if;
  end if;
  source_value:=nullif(btrim(p_data->>'contact_source'),'');
  if source_value is not null and source_value not in ('Facebook','Ikman.lk','Lanka Property','Website') then raise exception 'Choose a valid contact source'; end if;

  if p_action='record_call' then
    status_value:=coalesce(p_data->>'call_status','completed');
    if status_value not in ('scheduled','completed') then raise exception 'Choose scheduled or completed'; end if;
    if p_id is null then
      insert into public.crm_clients(customer_name,phone,contact_source,created_by,created_by_name)
      values(btrim(p_data->>'customer_name'),btrim(p_data->>'phone'),source_value,actor.id,actor.display_name) returning * into client;
    else
      select * into client from public.crm_clients where id=p_id for update;
      if client.id is null then raise exception 'Client not found'; end if;
    end if;
    client_key:=client.id;
    inquiry_key:=nullif(p_data->>'case_id','')::uuid;
    if inquiry_key is not null then
      select * into inquiry from public.crm_cases where id=inquiry_key and client_id=client_key and stage<>'call' for update;
      if inquiry.id is null then raise exception 'Inquiry not found for this client'; end if;
      if inquiry.closed_at is not null then raise exception 'Reopen this inquiry before adding calls'; end if;
    end if;
    insert into public.crm_calls(client_id,case_id,property_id,property_ref,contact_source,direction,called_at,notes,actor_name,status,completed_at)
    values(client_key,inquiry_key,prop.id,prop.ref_no,source_value,coalesce(p_data->>'direction','incoming'),coalesce(nullif(p_data->>'called_at','')::timestamptz,now()),
      coalesce(p_data->>'call_notes',''),actor.display_name,status_value,
      case when status_value='completed' then coalesce(nullif(p_data->>'called_at','')::timestamptz,now()) else null end) returning * into call_record;
    call_key:=call_record.id;
    event_label:=case when status_value='scheduled' then 'Call scheduled' else 'Call recorded' end;
    after_values:=to_jsonb(call_record)-'legacy_case_id';
  elsif p_action='client_details' then
    select * into client from public.crm_clients where id=p_id for update;
    if client.id is null then raise exception 'Client not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>client.updated_at then raise exception 'This client changed. Refresh before saving.'; end if;
    update public.crm_clients set customer_name=btrim(p_data->>'customer_name'),phone=btrim(p_data->>'phone'),
      contact_source=source_value,remarks=coalesce(p_data->>'remarks',''),feedback=coalesce(p_data->>'feedback',''),updated_at=clock_timestamp() where id=client.id;
    return jsonb_build_object('id',client.id,'client_id',client.id,'case_id',null);
  elsif p_action in ('convert_call','update_call','link_call') then
    -- Lock client, inquiry, then call consistently with inquiry mutations.
    select * into call_record from public.crm_calls where id=p_id;
    if call_record.id is null then raise exception 'Call not found'; end if;
    client_key:=call_record.client_id; call_key:=call_record.id;
    select * into strict client from public.crm_clients where id=client_key for update;
    inquiry_key:=case when p_action='link_call' then nullif(p_data->>'case_id','')::uuid else call_record.case_id end;
    if inquiry_key is not null then
      select * into inquiry from public.crm_cases where id=inquiry_key and client_id=client_key for update;
      if inquiry.id is null or inquiry.stage='call' then raise exception 'Inquiry not found for this client'; end if;
    end if;
    select * into strict call_record from public.crm_calls where id=p_id for update;
    before_values:=to_jsonb(call_record)-'legacy_case_id';
    if p_action='convert_call' and call_record.case_id is not null then
      return jsonb_build_object('id',call_key,'client_id',client_key,'case_id',call_record.case_id);
    end if;
    if inquiry.closed_at is not null then raise exception 'Reopen this inquiry before updating its calls'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>call_record.updated_at then raise exception 'This call changed. Refresh before saving.'; end if;
    if p_action='update_call' then
      -- Preserve the old status-only contract, and allow full corrections with revision checking.
      if not (p_data ? 'called_at') and call_record.status<>'scheduled' then raise exception 'Only scheduled calls can be updated without editing call details'; end if;
      status_value:=coalesce(p_data->>'call_status',call_record.status);
      if status_value not in ('scheduled','completed','cancelled') then raise exception 'Choose a valid call status'; end if;
      if not (p_data ? 'called_at') and status_value='scheduled' then raise exception 'Choose completed or cancelled'; end if;
      update public.crm_calls set status=status_value,
        completed_at=case when status_value='completed' then coalesce(completed_at,now()) else null end,
        called_at=coalesce(nullif(p_data->>'called_at','')::timestamptz,called_at),
        direction=coalesce(p_data->>'direction',direction),notes=coalesce(p_data->>'call_notes',notes),
        property_id=case when p_data ? 'ref_no' then prop.id else property_id end,
        property_ref=case when p_data ? 'ref_no' then prop.ref_no else property_ref end,
        contact_source=case when p_data ? 'contact_source' then source_value else contact_source end
      where id=call_key returning * into call_record;
      event_label:='Call details updated';
    elsif p_action='link_call' then
      if inquiry_key is null then raise exception 'Choose an existing inquiry'; end if;
      if call_record.case_id is not null and call_record.case_id<>inquiry_key then raise exception 'This call already belongs to another inquiry'; end if;
      if call_record.case_id=inquiry_key then return jsonb_build_object('id',call_key,'client_id',client_key,'case_id',inquiry_key); end if;
      update public.crm_calls set case_id=inquiry_key where id=call_key returning * into call_record;
      event_label:='Call linked to inquiry';
    else
      if call_record.status<>'completed' then raise exception 'Complete the call before converting it to an inquiry'; end if;
      if call_record.legacy_case_id is not null then
        select * into inquiry from public.crm_cases where id=call_record.legacy_case_id and client_id=client_key and stage='call' for update;
      end if;
      if inquiry.id is not null then
        update public.crm_cases set stage='inquiry',inquiry_status='Active',title=coalesce(nullif(btrim(p_data->>'title'),''),'Property inquiry'),updated_at=clock_timestamp() where id=inquiry.id;
        inquiry_key:=inquiry.id;
      else
        insert into public.crm_cases(client_id,title,customer_name,phone,contact_source,initial_property_id,stage,created_by,created_by_name)
        values(client_key,coalesce(nullif(btrim(p_data->>'title'),''),'Property inquiry'),client.customer_name,client.phone,call_record.contact_source,call_record.property_id,'inquiry',actor.id,actor.display_name) returning id into inquiry_key;
        if call_record.property_id is not null then
          insert into public.crm_options(case_id,kind,property_id,label) values(inquiry_key,'internal',call_record.property_id,call_record.property_ref);
        end if;
      end if;
      update public.crm_calls set case_id=inquiry_key where id=call_key returning * into call_record;
      event_label:='Call converted to inquiry';
    end if;
    after_values:=to_jsonb(call_record)-'legacy_case_id';
  else raise exception 'Unknown client or call action'; end if;
  if inquiry_key is not null then
    insert into public.crm_events(case_id,action,note,details,actor_name)
    values(inquiry_key,event_label,coalesce(call_record.notes,''),jsonb_build_object('call_id',call_key,'before',before_values,'after',after_values),actor.display_name);
    update public.crm_cases set updated_at=clock_timestamp() where id=inquiry_key;
  end if;
  update public.crm_clients set updated_at=clock_timestamp() where id=client_key;
  insert into public.crm_client_events(client_id,call_id,case_id,action,note,details,actor_name)
  values(client_key,call_key,inquiry_key,event_label,coalesce(call_record.notes,''),jsonb_build_object('before',before_values,'after',after_values),actor.display_name);
  return jsonb_build_object('id',coalesce(call_key,client_key),'client_id',client_key,'case_id',inquiry_key);
end $$;
revoke all on function public.crm_contact_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_contact_mutate(text,uuid,jsonb) to authenticated;

-- Keep the existing transactional workflow implementation private behind the current RPC.
alter function public.crm_mutate(text,uuid,jsonb) rename to crm_mutate_v0071;
revoke all on function public.crm_mutate_v0071(text,uuid,jsonb) from public,anon,authenticated;
create function public.crm_mutate(p_action text,p_case_id uuid default null,p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.crm_cases; o public.crm_options; actor text; saved jsonb; begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if p_action<>'create' then
    select * into c from public.crm_cases where id=p_case_id;
    if c.id is null then raise exception 'Client record not found'; end if;
    perform 1 from public.crm_clients where id=c.client_id for update;
    select * into strict c from public.crm_cases where id=p_case_id for update;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>c.updated_at then raise exception 'This record changed. Refresh the page before saving.'; end if;
  end if;
  if p_action='remove_option' then
    if c.closed_at is not null then raise exception 'Reopen this inquiry before making changes'; end if;
    select * into o from public.crm_options where id=(p_data->>'option_id')::uuid and case_id=p_case_id for update;
    if o.id is null then raise exception 'Property option not found'; end if;
    if o.kind<>'internal' or o.offered_at is not null or exists(select 1 from public.crm_appointments where option_id=o.id) then raise exception 'Only unshared internal options without appointments can be removed'; end if;
    select display_name into actor from public.profiles where id=auth.uid();
    insert into public.crm_events(case_id,action,note,details,actor_name) values(p_case_id,'Property option removed',o.label,to_jsonb(o),actor);
    delete from public.crm_options where id=o.id;
    update public.crm_cases set updated_at=clock_timestamp() where id=p_case_id;
    return p_case_id;
  elsif p_action='call' then
    if c.closed_at is not null then raise exception 'Reopen this inquiry before adding calls'; end if;
    saved:=public.crm_contact_mutate('record_call',c.client_id,(p_data-'expected_updated_at')||jsonb_build_object('case_id',p_case_id,'call_notes',coalesce(p_data->>'notes','')));
    return p_case_id;
  elsif p_action='call_update' then
    if not exists(select 1 from public.crm_calls where id=(p_data->>'call_id')::uuid and case_id=p_case_id) then raise exception 'Call not found for this client'; end if;
    saved:=public.crm_contact_mutate('update_call',(p_data->>'call_id')::uuid,(p_data-'expected_updated_at')||case when p_data ? 'expected_call_updated_at' then jsonb_build_object('expected_updated_at',p_data->>'expected_call_updated_at') else '{}'::jsonb end);
    return p_case_id;
  end if;
  return public.crm_mutate_v0071(p_action,p_case_id,p_data);
end $$;
revoke all on function public.crm_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_mutate(text,uuid,jsonb) to authenticated;

-- Maximum price is a hard limit; unrelated matches must never override a client's budget.
do $$ declare definition text; needle text := 'and (s.score->>''percent'')::integer >= 80'; begin
  definition:=pg_get_functiondef('public.crm_find_matches(jsonb)'::regprocedure);
  if position(needle in definition)=0 then raise exception 'Unexpected matching implementation'; end if;
  execute replace(definition,needle,'and (nullif(p_filters->>''price_max'','''') is null or p.price_total <= (p_filters->>''price_max'')::numeric) '||needle);
end $$;
notify pgrst,'reload schema';
commit;
