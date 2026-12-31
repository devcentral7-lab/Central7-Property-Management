-- Restore Drop for new change requests, keeping the Admin's existing list order.
-- Existing property status, history and automatic social queue routing are reused.
begin;
insert into public.app_settings(key,value)
values('status_change_options','["Closed","Data Change","Drop","Lost","Republish"]'::jsonb)
on conflict(key) do update
  set value=app_settings.value||'["Drop"]'::jsonb,updated_at=now()
  where jsonb_typeof(app_settings.value)='array' and not(app_settings.value ? 'Drop');
notify pgrst,'reload schema';
commit;
