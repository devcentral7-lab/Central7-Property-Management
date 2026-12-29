-- Manage the same CRM agent contacts from the Property Management workspace.
begin;
alter table public.crm_clients add column agent_active boolean not null default true;
create index crm_clients_agent_directory_idx on public.crm_clients(agent_active,customer_name,id) where call_type='agent';

create function public.crm_agent_directory_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return (select jsonb_build_object('total',count(*),'active',count(*) filter(where agent_active),
    'archived',count(*) filter(where not agent_active),'review',count(*) filter(where agent_active and agent_phone_needs_review))
    from public.crm_clients where call_type='agent');
end;$$;

create function public.crm_manage_agent(p_action text,p_id uuid default null,p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.crm_clients; actor text; agent_name text; company text; primary_phone text; other_phone text;
  before_values jsonb; after_values jsonb; event_name text;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid agent data'; end if;
  if p_action is null or p_action not in ('create','update','archive','restore') then raise exception 'Invalid agent action'; end if;
  select display_name into actor from public.profiles where id=auth.uid() and active;
  if p_action<>'create' then
    select * into c from public.crm_clients where id=p_id and call_type='agent' for update;
    if c.id is null then raise exception 'Agent not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is null or (p_data->>'expected_updated_at')::timestamptz<>c.updated_at then
      raise exception 'This agent changed. Refresh the page before saving.';
    end if;
    before_values:=jsonb_build_object('name',c.customer_name,'company',c.company_name,'phone',c.phone,'phone_2',c.phone_2,'active',c.agent_active,'needs_review',c.agent_phone_needs_review);
  end if;
  if p_action in ('create','update') then
    if jsonb_typeof(p_data->'name') is distinct from 'string' or jsonb_typeof(p_data->'phone') is distinct from 'string' then raise exception 'Enter an agent name and phone number'; end if;
    if (p_data ? 'company_name' and jsonb_typeof(p_data->'company_name') is distinct from 'string') or (p_data ? 'phone_2' and jsonb_typeof(p_data->'phone_2') is distinct from 'string') then raise exception 'Invalid company or additional phone'; end if;
    if p_data ? 'phone_verified' and jsonb_typeof(p_data->'phone_verified') is distinct from 'boolean' then raise exception 'Invalid phone verification'; end if;
    agent_name:=btrim(p_data->>'name');company:=btrim(coalesce(p_data->>'company_name',''));
    primary_phone:=btrim(p_data->>'phone');other_phone:=btrim(coalesce(p_data->>'phone_2',''));
    if length(agent_name) not between 1 and 200 or length(company)>500 then raise exception 'Enter a valid agent name and company'; end if;
    if length(primary_phone) not between 7 and 40 or primary_phone !~ '^[+0-9 ()-]+$' or length(public.crm_phone_key(primary_phone))<7 then raise exception 'Enter a valid phone number'; end if;
    if other_phone<>'' and (length(other_phone) not between 7 and 40 or other_phone !~ '^[+0-9 ()-]+$' or length(public.crm_phone_key(other_phone))<7) then raise exception 'Enter a valid additional phone number'; end if;
    if p_action='create' then
      insert into public.crm_clients(customer_name,phone,call_type,company_name,phone_2,created_by,created_by_name)
        values(agent_name,primary_phone,'agent',company,other_phone,auth.uid(),actor) returning * into c;
      event_name:='Agent added to directory';
    else
      update public.crm_clients set customer_name=agent_name,phone=primary_phone,company_name=company,phone_2=other_phone,
        agent_phone_needs_review=case when coalesce((p_data->>'phone_verified')::boolean,false) then false else agent_phone_needs_review end,
        updated_at=clock_timestamp() where id=c.id returning * into c;
      event_name:='Agent directory details updated';
    end if;
  else
    if p_action='archive' and not c.agent_active then raise exception 'This agent is already archived'; end if;
    if p_action='restore' and c.agent_active then raise exception 'This agent is already active'; end if;
    update public.crm_clients set agent_active=p_action='restore',updated_at=clock_timestamp() where id=c.id returning * into c;
    event_name:=case when p_action='archive' then 'Agent archived from directory' else 'Agent restored to directory' end;
  end if;
  after_values:=jsonb_build_object('name',c.customer_name,'company',c.company_name,'phone',c.phone,'phone_2',c.phone_2,'active',c.agent_active,'needs_review',c.agent_phone_needs_review);
  insert into public.crm_client_events(client_id,action,actor_name,details)
    values(c.id,event_name,actor,jsonb_build_object('before',before_values,'after',after_values));
  return c.id;
end;$$;
revoke all on function public.crm_agent_directory_summary(),public.crm_manage_agent(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_agent_directory_summary(),public.crm_manage_agent(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
