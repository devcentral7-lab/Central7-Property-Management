-- Restrict selectable listing choices. Existing Buy/Rent Wanted records are retained.
begin;
insert into public.app_settings(key,value) values('opportunity_types','["Sell","Rent Out"]'::jsonb)
on conflict(key) do update set value=excluded.value,updated_at=now();
commit;
