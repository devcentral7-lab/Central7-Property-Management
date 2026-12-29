-- Listing staff can search a minimal agent contact projection without CRM access.
begin;
create function public.search_property_agents(p_query text)
returns table(id uuid,name text,company_name text,phone text,phone_2 text,needs_review boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare term text:=lower(left(btrim(coalesce(p_query,'')),100));
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if term='' then return; end if;
  return query select c.id,c.customer_name,c.company_name,c.phone,c.phone_2,c.agent_phone_needs_review
    from public.crm_clients c
    where c.call_type='agent' and c.agent_active
      and (strpos(lower(c.customer_name),term)>0 or strpos(lower(c.company_name),term)>0
        or strpos(c.phone,term)>0 or strpos(c.phone_2,term)>0)
    order by c.customer_name,c.id limit 10;
end;$$;
revoke all on function public.search_property_agents(text) from public,anon,authenticated;
grant execute on function public.search_property_agents(text) to authenticated;
notify pgrst,'reload schema';
commit;
