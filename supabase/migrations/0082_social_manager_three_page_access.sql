-- Social Media Manager has dashboard, approved queue operations and own profile only.
-- The enum and account-management option already exist (0055/0056).
begin;

-- Existing business-table policies/RPCs use is_staff for general listing work.
-- Queue authorization uses can_access_social_media_queue independently.
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.active
    and p.role::text in ('Admin','User'));
$$;

create policy social_manager_own_profile on public.profiles as restrictive
  for all to authenticated
  using(not public.is_social_media_manager() or id=auth.uid())
  with check(not public.is_social_media_manager() or id=auth.uid());

-- Restrictive policies also cover former ownership and broad authenticated
-- policies; changing an existing User to this role must revoke that old access.
do $$ declare target record; begin
  for target in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','finance') and c.relkind in ('r','p') and c.relrowsecurity
      and not (n.nspname='public' and c.relname in ('profiles','social_media_queue'))
  loop
    execute format('create policy social_manager_business_access_guard on %I.%I as restrictive for all to authenticated using (not public.is_social_media_manager()) with check (not public.is_social_media_manager())',target.nspname,target.relname);
  end loop;
end;$$;

create policy social_manager_approved_queue on public.social_media_queue as restrictive
  for all to authenticated
  using(not public.is_social_media_manager() or approved_at is not null)
  with check(not public.is_social_media_manager() or approved_at is not null);

-- A minimal queue card needs these fields, without granting listing/contact,
-- document, search, history or editing access to the properties table.
create view public.social_queue_listing_summaries as
  select q.ref_no,p.opportunity_type,p.property_type,p.city,p.status
  from public.social_media_queue q join public.properties p on p.id=q.property_id
  where q.approved_at is not null and public.can_access_social_media_queue()
    and (public.is_staff() or public.is_social_media_manager());
revoke all on public.social_queue_listing_summaries from public,anon,authenticated;
grant select on public.social_queue_listing_summaries to authenticated;

create or replace function public.social_dashboard_queue_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not (public.is_staff() or public.is_social_media_manager()) or not public.can_access_social_media_queue() then
    raise exception 'Not authorized';
  end if;
  return (select jsonb_build_object('first_done',min(completed_at),'first_approved',min(approved_at),
    'pendingPublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action in ('Publish','New Ad Published')),
    'pendingRepublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action='Republish'),
    'pendingOther',count(*) filter(where approved_at is not null and completed_at is null and coalesce(approved_action,'') not in ('Publish','New Ad Published','Republish')),
    'doneTotal',count(*) filter(where approved_at is not null and completed_at is not null)) from public.social_media_queue);
end;$$;
notify pgrst,'reload schema';
commit;
