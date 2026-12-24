-- Separate client identity, individual calls, and inquiry lifecycles without deleting history.
begin;

create table public.crm_clients (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (length(btrim(customer_name)) between 1 and 200),
  phone text not null check (length(phone) between 7 and 40 and phone ~ '^[+0-9 ()-]+$'),
  contact_source text check (contact_source in ('Facebook','Ikman.lk','Lanka Property','Website')),
  remarks text not null default '' check (length(remarks) <= 8000),
  feedback text not null default '' check (length(feedback) <= 8000),
  created_by uuid not null references public.profiles(id),
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_clients_phone_idx on public.crm_clients ((regexp_replace(phone, '[^0-9]', '', 'g')));
create index crm_clients_updated_idx on public.crm_clients(updated_at desc, id);

-- Preserve ambiguous historical contacts separately; do not merge people by phone alone.
insert into public.crm_clients(id,customer_name,phone,contact_source,remarks,feedback,created_by,created_by_name,created_at,updated_at)
select id,customer_name,phone,contact_source,remarks,feedback,created_by,created_by_name,created_at,updated_at from public.crm_cases;
alter table public.crm_cases
  add column client_id uuid references public.crm_clients(id),
  add column title text not null default 'Property inquiry' check (length(btrim(title)) between 1 and 200);
update public.crm_cases set client_id = id;
alter table public.crm_cases alter column client_id set not null;
alter table public.crm_cases add constraint crm_cases_client_pair unique(id,client_id);
create index crm_cases_client_idx on public.crm_cases(client_id,created_at desc);

alter table public.crm_calls
  add column client_id uuid references public.crm_clients(id),
  add column legacy_case_id uuid references public.crm_cases(id),
  add column property_id uuid references public.properties(id),
  add column property_ref text,
  add column contact_source text check (contact_source in ('Facebook','Ikman.lk','Lanka Property','Website'));
update public.crm_calls call set client_id = c.client_id, legacy_case_id = c.id,
  property_id = c.initial_property_id, property_ref = p.ref_no, contact_source = c.contact_source
from public.crm_cases c left join public.properties p on p.id = c.initial_property_id where c.id = call.case_id;
alter table public.crm_calls alter column case_id drop not null;
-- Call-only legacy containers remain stored, with their options and timeline intact.
update public.crm_calls call set case_id = null from public.crm_cases c where c.id = call.case_id and c.stage = 'call';
alter table public.crm_calls alter column client_id set not null;
alter table public.crm_calls add constraint crm_calls_client_case_fk foreign key(case_id,client_id) references public.crm_cases(id,client_id);
create index crm_calls_client_idx on public.crm_calls(client_id,called_at desc,id);

create table public.crm_client_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.crm_clients(id),
  call_id uuid references public.crm_calls(id),
  case_id uuid references public.crm_cases(id),
  action text not null,
  note text not null default '',
  actor_name text not null,
  occurred_at timestamptz not null default now()
);
create index crm_client_events_client_idx on public.crm_client_events(client_id,occurred_at desc);
do $$ declare t text; begin
  foreach t in array array['crm_clients','crm_client_events'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('create policy crm_admin_read on public.%I for select to authenticated using (public.is_admin())',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
  end loop;
end $$;

-- Existing inquiry RPCs remain compatible; they inherit the owning client on inserts.
create function public.crm_inherit_client() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.crm_cases; begin
  if tg_table_name = 'crm_cases' then
    if new.client_id is null then
      insert into public.crm_clients(customer_name,phone,contact_source,created_by,created_by_name)
      values(new.customer_name,new.phone,new.contact_source,new.created_by,new.created_by_name) returning id into new.client_id;
    end if;
  elsif new.case_id is not null then
    select * into strict c from public.crm_cases where id=new.case_id;
    new.client_id := coalesce(new.client_id,c.client_id);
    new.property_id := coalesce(new.property_id,c.initial_property_id);
    if new.property_ref is null and new.property_id is not null then select ref_no into new.property_ref from public.properties where id=new.property_id; end if;
    new.contact_source := coalesce(new.contact_source,c.contact_source);
  end if;
  return new;
end $$;
create trigger crm_cases_inherit_client before insert on public.crm_cases for each row execute function public.crm_inherit_client();
create trigger crm_calls_inherit_client before insert on public.crm_calls for each row execute function public.crm_inherit_client();
revoke all on function public.crm_inherit_client() from public,anon,authenticated;

-- Keep inquiry identity displays synchronized; remarks/feedback remain inquiry-specific.
create function public.crm_sync_client_identity() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if tg_table_name = 'crm_clients' then
    update public.crm_cases set customer_name=new.customer_name,phone=new.phone,contact_source=new.contact_source,updated_at=clock_timestamp() where client_id=new.id;
  else
    update public.crm_clients set customer_name=new.customer_name,phone=new.phone,contact_source=new.contact_source,updated_at=clock_timestamp() where id=new.client_id;
    update public.crm_cases set customer_name=new.customer_name,phone=new.phone,contact_source=new.contact_source,updated_at=clock_timestamp() where client_id=new.client_id and id<>new.id;
  end if;
  return new;
end $$;
create trigger crm_clients_identity after update of customer_name,phone,contact_source on public.crm_clients for each row execute function public.crm_sync_client_identity();
create trigger crm_cases_identity after update of customer_name,phone,contact_source on public.crm_cases for each row execute function public.crm_sync_client_identity();
revoke all on function public.crm_sync_client_identity() from public,anon,authenticated;

-- Reopened inquiries remain inquiries even before requirements have been entered.
do $$ declare definition text; needle text := 'stage = case when inquiry_filters = ''{}'' then ''call'' else ''inquiry'' end'; begin
  definition := pg_get_functiondef('public.crm_mutate(text,uuid,jsonb)'::regprocedure);
  if position(needle in definition)=0 then raise exception 'Unexpected CRM reopen implementation'; end if;
  execute replace(definition,needle,'stage = ''inquiry''');
end $$;

create function public.crm_contact_mutate(p_action text,p_id uuid default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  actor public.profiles; client public.crm_clients; call_record public.crm_calls; inquiry public.crm_cases; prop public.properties;
  client_key uuid; call_key uuid; inquiry_key uuid; status_value text; source_value text; event_label text;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  select * into strict actor from public.profiles where id=auth.uid() and active;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if (p_action='client_details' or p_action='record_call' and p_id is null)
    and length(regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g'))<7 then raise exception 'Enter a valid customer phone number'; end if;
  if p_action = 'record_call' then
    status_value := coalesce(p_data->>'call_status','completed');
    if status_value not in ('scheduled','completed') then raise exception 'Choose scheduled or completed'; end if;
    if coalesce(p_data->>'direction','incoming') not in ('incoming','outgoing') then raise exception 'Choose a call direction'; end if;
    if length(coalesce(p_data->>'call_notes',''))>8000 then raise exception 'Call notes are too long'; end if;
    if nullif(btrim(p_data->>'ref_no'),'') is not null then
      select * into prop from public.properties where ref_no=upper(btrim(p_data->>'ref_no'));
      if prop.id is null then raise exception 'Property reference not found'; end if;
    end if;
    if p_id is null then
      -- Serialize new contacts by normalized phone; users explicitly select existing clients.
      perform pg_advisory_xact_lock(hashtext(regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g')));
      if exists(select 1 from public.crm_clients where regexp_replace(phone,'[^0-9]','','g')=regexp_replace(p_data->>'phone','[^0-9]','','g')) then
        raise exception 'This phone number already belongs to a client. Choose Existing Client.';
      end if;
      insert into public.crm_clients(customer_name,phone,contact_source,created_by,created_by_name)
      values(btrim(p_data->>'customer_name'),btrim(p_data->>'phone'),nullif(btrim(p_data->>'contact_source'),''),actor.id,actor.display_name) returning * into client;
    else
      select * into client from public.crm_clients where id=p_id for update;
      if client.id is null then raise exception 'Client not found'; end if;
    end if;
    source_value := case when p_data ? 'contact_source' then nullif(btrim(p_data->>'contact_source'),'') else client.contact_source end;
    insert into public.crm_calls(client_id,property_id,property_ref,contact_source,direction,called_at,notes,actor_name,status,completed_at)
    values(client.id,prop.id,prop.ref_no,source_value,coalesce(p_data->>'direction','incoming'),coalesce(nullif(p_data->>'called_at','')::timestamptz,now()),
      coalesce(p_data->>'call_notes',''),actor.display_name,status_value,
      case when status_value='completed' then coalesce(nullif(p_data->>'called_at','')::timestamptz,now()) else null end) returning id into call_key;
    client_key := client.id;
    event_label := case when status_value='scheduled' then 'Call scheduled' else 'Call recorded' end;
  elsif p_action = 'client_details' then
    select * into client from public.crm_clients where id=p_id for update;
    if client.id is null then raise exception 'Client not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz<>client.updated_at then raise exception 'This client changed. Refresh before saving.'; end if;
    update public.crm_clients set customer_name=btrim(p_data->>'customer_name'),phone=btrim(p_data->>'phone'),
      contact_source=nullif(btrim(p_data->>'contact_source'),''),remarks=coalesce(p_data->>'remarks',''),feedback=coalesce(p_data->>'feedback',''),updated_at=clock_timestamp()
    where id=client.id;
    client_key := client.id; event_label := 'Client details updated';
  elsif p_action in ('convert_call','update_call') then
    select * into call_record from public.crm_calls where id=p_id for update;
    if call_record.id is null then raise exception 'Call not found'; end if;
    client_key := call_record.client_id; call_key := call_record.id; inquiry_key := call_record.case_id;
    if p_action = 'update_call' then
      if call_record.status<>'scheduled' then raise exception 'Only scheduled calls can be updated'; end if;
      if p_data->>'call_status' is null or p_data->>'call_status' not in ('completed','cancelled') then raise exception 'Choose completed or cancelled'; end if;
      if exists(select 1 from public.crm_cases where id=call_record.case_id and closed_at is not null) then raise exception 'Reopen this inquiry before updating its calls'; end if;
      update public.crm_calls set status=p_data->>'call_status',completed_at=case when p_data->>'call_status'='completed' then now() else null end where id=call_record.id;
      event_label := 'Call ' || (p_data->>'call_status');
    else
      -- A locked call is converted at most once, including double clicks and retries.
      if call_record.case_id is not null then return jsonb_build_object('id',call_key,'client_id',client_key,'case_id',inquiry_key); end if;
      if call_record.status<>'completed' then raise exception 'Complete the call before converting it to an inquiry'; end if;
      select * into strict client from public.crm_clients where id=client_key for update;
      if call_record.legacy_case_id is not null then
        select * into inquiry from public.crm_cases where id=call_record.legacy_case_id and client_id=client_key and stage='call' for update;
      end if;
      if inquiry.id is not null then
        update public.crm_cases set stage='inquiry',inquiry_status='Active',title=coalesce(nullif(btrim(p_data->>'title'),''),'Property inquiry'),updated_at=clock_timestamp() where id=inquiry.id;
        inquiry_key := inquiry.id;
      else
        insert into public.crm_cases(client_id,title,customer_name,phone,contact_source,initial_property_id,stage,created_by,created_by_name)
        values(client_key,coalesce(nullif(btrim(p_data->>'title'),''),'Property inquiry'),client.customer_name,client.phone,call_record.contact_source,call_record.property_id,'inquiry',actor.id,actor.display_name)
        returning id into inquiry_key;
        if call_record.property_id is not null then
          insert into public.crm_options(case_id,kind,property_id,label) values(inquiry_key,'internal',call_record.property_id,call_record.property_ref);
        end if;
      end if;
      update public.crm_calls set case_id=inquiry_key where id=call_record.id;
      event_label := 'Call converted to inquiry';
    end if;
    if inquiry_key is not null then
      insert into public.crm_events(case_id,action,note,details,actor_name)
      values(inquiry_key,event_label,call_record.notes,jsonb_build_object('call_id',call_key),actor.display_name);
      update public.crm_cases set updated_at=clock_timestamp() where id=inquiry_key;
    end if;
  else raise exception 'Unknown client or call action'; end if;
  update public.crm_clients set updated_at=clock_timestamp() where id=client_key;
  insert into public.crm_client_events(client_id,call_id,case_id,action,note,actor_name)
  values(client_key,call_key,inquiry_key,event_label,coalesce(p_data->>'call_notes',''),actor.display_name);
  return jsonb_build_object('id',coalesce(call_key,client_key),'client_id',client_key,'case_id',inquiry_key);
end $$;
revoke all on function public.crm_contact_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_contact_mutate(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
