-- Agent directory metadata on existing Admin-only CRM contacts. No calls are fabricated.
begin;
alter table public.crm_clients
  add column company_name text not null default '' check(length(company_name)<=500),
  add column phone_2 text not null default '' check(phone_2='' or (length(phone_2) between 7 and 40 and phone_2 ~ '^[+0-9 ()-]+$')),
  add column agent_phone_needs_review boolean not null default false,
  add column agent_import_key text unique,
  add column agent_import_data jsonb;
alter table public.crm_clients add constraint crm_clients_agent_import_check
  check(agent_import_key is null or (call_type='agent' and agent_import_data is not null and jsonb_typeof(agent_import_data)='object'));
notify pgrst,'reload schema';
commit;
