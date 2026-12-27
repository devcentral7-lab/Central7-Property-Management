-- Make Website available to new listings, change requests, and publishing queues.
begin;

alter type public.social_platform add value if not exists 'Website';

-- Keep every saved platform and its order; append Website only when absent.
insert into public.app_settings (key, value, updated_at)
values ('social_media_platforms', '["Ikman","LPW","Facebook","Instagram","Website"]'::jsonb, now())
on conflict (key) do update
set value = app_settings.value || '["Website"]'::jsonb,
    updated_at = now()
where not (app_settings.value @> '["Website"]'::jsonb);

notify pgrst, 'reload schema';
commit;
