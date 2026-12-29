-- Staff agent management uses bounded RPC projections; CRM tables stay Admin-only.
begin;
alter table public.crm_clients add column agent_blacklisted boolean not null default false;
alter table public.properties add column contact_agent_id uuid references public.crm_clients(id);
create index properties_contact_agent_idx on public.properties(contact_agent_id) where contact_agent_id is not null;
create index crm_clients_agent_creator_idx on public.crm_clients(created_by,customer_name,id) where call_type='agent';

create function public.crm_agent_directory(p_query text default '',p_status text default 'active',p_page integer default 1,p_creator uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare term text:=lower(left(btrim(coalesce(p_query,'')),100)); phone_term text:=public.crm_phone_key(term); result jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if p_status is null or p_status not in ('active','blacklisted','review','archived','all') or p_page is null or p_page not between 1 and 10000 then raise exception 'Invalid agent filter'; end if;
  with scoped as (
    select c.id,c.customer_name,c.company_name,c.phone,c.phone_2,c.phone_key,c.agent_active,c.agent_blacklisted,
      c.agent_phone_needs_review,c.updated_at,c.created_by,c.created_by_name,c.created_at
    from public.crm_clients c where c.call_type='agent' and (p_creator is null or c.created_by=p_creator)
  ), filtered as (
    select * from scoped c where
      (p_status='all' or p_status='blacklisted' and c.agent_blacklisted or p_status='archived' and not c.agent_active
        or p_status in ('active','review') and c.agent_active and not c.agent_blacklisted and (p_status<>'review' or c.agent_phone_needs_review))
      and (term='' or strpos(lower(c.customer_name),term)>0 or strpos(lower(c.company_name),term)>0
        or strpos(c.phone,term)>0 or strpos(c.phone_2,term)>0 or length(phone_term)>=2 and strpos(c.phone_key,phone_term)>0)
  ) select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(r)) from (select id,customer_name,company_name,phone,phone_2,agent_active,agent_blacklisted,
      agent_phone_needs_review,updated_at,created_by,created_by_name,created_at from filtered order by customer_name,id limit 25 offset (p_page-1)*25) r),'[]'::jsonb),
    'total',(select count(*) from filtered),
    'stats',(select jsonb_build_object('total',count(*),'active',count(*) filter(where agent_active and not agent_blacklisted),
      'blacklisted',count(*) filter(where agent_blacklisted),'archived',count(*) filter(where not agent_active),
      'review',count(*) filter(where agent_active and not agent_blacklisted and agent_phone_needs_review)) from scoped),
    'creators',coalesce((select jsonb_agg(to_jsonb(r) order by r.name,r.id) from (
      select c.created_by id,coalesce(p.display_name,max(c.created_by_name)) name from public.crm_clients c
      left join public.profiles p on p.id=c.created_by where c.call_type='agent' group by c.created_by,p.display_name) r),'[]'::jsonb)
  ) into result;
  return result;
end;$$;

create or replace function public.crm_agent_directory_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  return (select jsonb_build_object('total',count(*),'active',count(*) filter(where agent_active and not agent_blacklisted),
    'blacklisted',count(*) filter(where agent_blacklisted),'archived',count(*) filter(where not agent_active),
    'review',count(*) filter(where agent_active and not agent_blacklisted and agent_phone_needs_review)) from public.crm_clients where call_type='agent');
end;$$;

create or replace function public.crm_manage_agent(p_action text,p_id uuid default null,p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.crm_clients; actor text; agent_name text; company text; primary_phone text; other_phone text;
  before_values jsonb; after_values jsonb; event_name text;
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid agent data'; end if;
  if p_action is null or p_action not in ('create','update','archive','restore') then raise exception 'Invalid agent action'; end if;
  if p_action in ('archive','restore') and not public.is_admin() then raise exception 'Only Admins can archive or restore agents'; end if;
  select display_name into actor from public.profiles where id=auth.uid() and active;
  if p_action<>'create' then
    select * into c from public.crm_clients where id=p_id and call_type='agent' for update;
    if c.id is null then raise exception 'Agent not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is null or (p_data->>'expected_updated_at')::timestamptz<>c.updated_at then raise exception 'This agent changed. Refresh the page before saving.'; end if;
    before_values:=jsonb_build_object('name',c.customer_name,'company',c.company_name,'phone',c.phone,'phone_2',c.phone_2,'active',c.agent_active,'blacklisted',c.agent_blacklisted,'needs_review',c.agent_phone_needs_review);
  end if;
  if p_action in ('create','update') then
    if jsonb_typeof(p_data->'name') is distinct from 'string' or jsonb_typeof(p_data->'phone') is distinct from 'string' then raise exception 'Enter an agent name and phone number'; end if;
    if (p_data ? 'company_name' and jsonb_typeof(p_data->'company_name') is distinct from 'string') or (p_data ? 'phone_2' and jsonb_typeof(p_data->'phone_2') is distinct from 'string') then raise exception 'Invalid company or additional phone'; end if;
    if p_data ? 'phone_verified' and jsonb_typeof(p_data->'phone_verified') is distinct from 'boolean' then raise exception 'Invalid phone verification'; end if;
    if p_data ? 'blacklisted' and jsonb_typeof(p_data->'blacklisted') is distinct from 'boolean' then raise exception 'Invalid blacklist status'; end if;
    agent_name:=btrim(p_data->>'name');company:=btrim(coalesce(p_data->>'company_name',''));
    primary_phone:=btrim(p_data->>'phone');other_phone:=btrim(coalesce(p_data->>'phone_2',''));
    if length(agent_name) not between 1 and 200 or length(company)>500 then raise exception 'Enter a valid agent name and company'; end if;
    if length(primary_phone) not between 7 and 40 or primary_phone !~ '^[+0-9 ()-]+$' or length(public.crm_phone_key(primary_phone))<7 then raise exception 'Enter a valid phone number'; end if;
    if other_phone<>'' and (length(other_phone) not between 7 and 40 or other_phone !~ '^[+0-9 ()-]+$' or length(public.crm_phone_key(other_phone))<7) then raise exception 'Enter a valid additional phone number'; end if;
    if p_action='create' then
      insert into public.crm_clients(customer_name,phone,call_type,company_name,phone_2,agent_blacklisted,created_by,created_by_name)
        values(agent_name,primary_phone,'agent',company,other_phone,coalesce((p_data->>'blacklisted')::boolean,false),auth.uid(),actor) returning * into c;
      event_name:='Agent added to directory';
    else
      update public.crm_clients set customer_name=agent_name,phone=primary_phone,company_name=company,phone_2=other_phone,
        agent_blacklisted=case when p_data ? 'blacklisted' then (p_data->>'blacklisted')::boolean else agent_blacklisted end,
        agent_phone_needs_review=case when coalesce((p_data->>'phone_verified')::boolean,false) then false else agent_phone_needs_review end,
        updated_at=clock_timestamp() where id=c.id returning * into c;
      event_name:=case when c.agent_blacklisted is distinct from (before_values->>'blacklisted')::boolean then
        case when c.agent_blacklisted then 'Agent blacklisted' else 'Agent removed from blacklist' end else 'Agent directory details updated' end;
    end if;
  else
    if p_action='archive' and not c.agent_active then raise exception 'This agent is already archived'; end if;
    if p_action='restore' and c.agent_active then raise exception 'This agent is already active'; end if;
    update public.crm_clients set agent_active=p_action='restore',updated_at=clock_timestamp() where id=c.id returning * into c;
    event_name:=case when p_action='archive' then 'Agent archived from directory' else 'Agent restored to directory' end;
  end if;
  after_values:=jsonb_build_object('name',c.customer_name,'company',c.company_name,'phone',c.phone,'phone_2',c.phone_2,'active',c.agent_active,'blacklisted',c.agent_blacklisted,'needs_review',c.agent_phone_needs_review);
  insert into public.crm_client_events(client_id,action,actor_name,details)
    values(c.id,event_name,actor,jsonb_build_object('before',before_values,'after',after_values));
  return c.id;
end;$$;

create or replace function public.search_property_agents(p_query text)
returns table(id uuid,name text,company_name text,phone text,phone_2 text,needs_review boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare term text:=lower(left(btrim(coalesce(p_query,'')),100));
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if term='' then return; end if;
  return query select c.id,c.customer_name,c.company_name,c.phone,c.phone_2,c.agent_phone_needs_review
    from public.crm_clients c where c.call_type='agent' and c.agent_active and not c.agent_blacklisted
      and (strpos(lower(c.customer_name),term)>0 or strpos(lower(c.company_name),term)>0 or strpos(c.phone,term)>0 or strpos(c.phone_2,term)>0)
    order by c.customer_name,c.id limit 10;
end;$$;

create function public.check_property_agent_blacklist() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare agent public.crm_clients; candidate record; name_key text; phone1 text; phone2 text;
begin
  -- Preserve old listings and allow unrelated edits after an agent is blacklisted.
  if TG_OP='UPDATE' and row(new.contact_type,new.contact_name,new.contact_phone_1,new.contact_phone_2,new.contact_agent_id)
    is not distinct from row(old.contact_type,old.contact_name,old.contact_phone_1,old.contact_phone_2,old.contact_agent_id) then return new; end if;
  if new.contact_type::text<>'Partner' then new.contact_agent_id:=null; return new; end if;
  name_key:=lower(regexp_replace(btrim(new.contact_name),'\s+',' ','g'));
  phone1:=public.crm_phone_key(new.contact_phone_1);phone2:=public.crm_phone_key(new.contact_phone_2);
  if new.contact_agent_id is not null then
    select * into agent from public.crm_clients where id=new.contact_agent_id and call_type='agent' for share;
    if agent.id is null then raise exception 'Select a valid agent'; end if;
    if agent.agent_blacklisted then raise exception 'This agent is blacklisted and cannot be used for a new property contact'; end if;
    if not agent.agent_active then raise exception 'This agent is archived. Select an active agent'; end if;
    if name_key<>lower(regexp_replace(btrim(agent.customer_name),'\s+',' ','g')) or phone1 not in (agent.phone_key,public.crm_phone_key(agent.phone_2)) then
      raise exception 'Agent details changed. Select the agent again or enter the contact manually';
    end if;
    -- A selected agent identifies the individual when different agents share an office number.
    return new;
  end if;
  -- Old forms/manual entry cannot bypass the blacklist by omitting the selected ID.
  for candidate in select c.id,c.agent_blacklisted from public.crm_clients c where c.call_type='agent'
    and (lower(regexp_replace(btrim(c.customer_name),'\s+',' ','g'))=name_key
      or length(phone1)>=7 and phone1 in (c.phone_key,public.crm_phone_key(c.phone_2))
      or length(phone2)>=7 and phone2 in (c.phone_key,public.crm_phone_key(c.phone_2))) order by c.id for share
  loop
    if candidate.agent_blacklisted then raise exception 'This agent is blacklisted. Choose a different agent from the directory'; end if;
  end loop;
  return new;
end;$$;
create trigger properties_agent_blacklist before insert or update of contact_type,contact_name,contact_phone_1,contact_phone_2,contact_agent_id
  on public.properties for each row execute function public.check_property_agent_blacklist();

revoke all on function public.crm_agent_directory(text,text,integer,uuid),public.crm_agent_directory_summary(),public.crm_manage_agent(text,uuid,jsonb),public.search_property_agents(text),public.check_property_agent_blacklist() from public,anon,authenticated;
grant execute on function public.crm_agent_directory(text,text,integer,uuid),public.crm_agent_directory_summary(),public.crm_manage_agent(text,uuid,jsonb),public.search_property_agents(text) to authenticated;
notify pgrst,'reload schema';
commit;
