-- Only Admins may change blacklist/activation; staff can still edit contact details.
begin;
alter function public.crm_manage_agent(text,uuid,jsonb) rename to crm_manage_agent_v0089;
revoke all on function public.crm_manage_agent_v0089(text,uuid,jsonb) from public,anon,authenticated;
create function public.crm_manage_agent(p_action text,p_id uuid default null,p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare agent public.crm_clients; actor text; old_active boolean; requested_blacklist boolean;
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid agent data'; end if;
  if p_action='set_active' then
    if not public.is_admin() then raise exception 'Only Admins can activate or deactivate agents'; end if;
    if jsonb_typeof(p_data->'active') is distinct from 'boolean' then raise exception 'Choose a valid activation status'; end if;
    select * into agent from public.crm_clients where id=p_id and call_type='agent' for update;
    if agent.id is null then raise exception 'Agent not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is null or (p_data->>'expected_updated_at')::timestamptz<>agent.updated_at then
      raise exception 'This agent changed. Refresh the page before saving.';
    end if;
    if agent.agent_active=(p_data->>'active')::boolean then return agent.id; end if;
    old_active:=agent.agent_active;
    update public.crm_clients set agent_active=(p_data->>'active')::boolean,updated_at=clock_timestamp() where id=agent.id returning * into agent;
    select display_name into actor from public.profiles where id=auth.uid() and active;
    insert into public.crm_client_events(client_id,action,actor_name,details)
      values(agent.id,case when agent.agent_active then 'Agent activated' else 'Agent deactivated' end,actor,
        jsonb_build_object('before',jsonb_build_object('active',old_active,'blacklisted',agent.agent_blacklisted),
          'after',jsonb_build_object('active',agent.agent_active,'blacklisted',agent.agent_blacklisted)));
    return agent.id;
  end if;
  if p_action in ('create','update') and p_data ? 'blacklisted' and not public.is_admin() then
    if jsonb_typeof(p_data->'blacklisted') is distinct from 'boolean' then raise exception 'Invalid blacklist status'; end if;
    requested_blacklist:=(p_data->>'blacklisted')::boolean;
    if p_action='create' then
      if requested_blacklist then raise exception 'Only Admins can change agent blacklist status'; end if;
    else
      select * into agent from public.crm_clients where id=p_id and call_type='agent' for update;
      if agent.id is null then raise exception 'Agent not found'; end if;
      if requested_blacklist is distinct from agent.agent_blacklisted then raise exception 'Only Admins can change agent blacklist status'; end if;
    end if;
  end if;
  return public.crm_manage_agent_v0089(p_action,p_id,p_data);
end;$$;
revoke all on function public.crm_manage_agent(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_manage_agent(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
