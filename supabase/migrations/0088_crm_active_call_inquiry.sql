-- Validate the selected inquiry at save time, including status changes after search.
begin;
alter function public.crm_contact_mutate(text,uuid,jsonb) rename to crm_contact_mutate_v0087;
revoke all on function public.crm_contact_mutate_v0087(text,uuid,jsonb) from public,anon,authenticated;
create function public.crm_contact_mutate(p_action text,p_id uuid default null,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare client_key uuid; inquiry public.crm_cases;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Invalid CRM data'; end if;
  if p_action in ('record_call','link_call') and nullif(p_data->>'case_id','') is not null then
    if p_action='record_call' then client_key:=p_id;
    else select client_id into client_key from public.crm_calls where id=p_id;
    end if;
    if client_key is null then raise exception 'Select an existing client or agent before linking this call'; end if;
    -- Match the existing mutation lock order: contact, inquiry, then call.
    perform 1 from public.crm_clients where id=client_key for update;
    select * into inquiry from public.crm_cases where id=(p_data->>'case_id')::uuid and client_id=client_key for update;
    if inquiry.id is null or inquiry.stage='call' then raise exception 'Inquiry not found for this client'; end if;
    if inquiry.closed_at is not null then raise exception 'Reopen this inquiry before adding calls'; end if;
    if inquiry.inquiry_status is distinct from 'Active' then raise exception 'Choose an active inquiry before linking this call'; end if;
  end if;
  return public.crm_contact_mutate_v0087(p_action,p_id,p_data);
end;$$;
revoke all on function public.crm_contact_mutate(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_contact_mutate(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
