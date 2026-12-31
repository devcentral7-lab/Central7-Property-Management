-- A separate staff contact for a listing; preserve creator and owner/partner contact details.
begin;
alter table public.properties
  add column assigned_user_id uuid references public.profiles(id),
  add column assignment_version integer not null default 0 check(assignment_version>=0),
  add column assigned_at timestamptz,
  add column assigned_by uuid references public.profiles(id);
create index properties_assigned_user_idx on public.properties(assigned_user_id) where assigned_user_id is not null;

create function public.guard_property_staff_assignment() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor public.profiles; recipient public.profiles;
begin
  if tg_op='UPDATE' and new.assigned_user_id is not distinct from old.assigned_user_id then
    new.assignment_version:=old.assignment_version;new.assigned_at:=old.assigned_at;new.assigned_by:=old.assigned_by;
    return new;
  end if;
  if tg_op='INSERT' and new.assigned_user_id is null then
    new.assignment_version:=0;new.assigned_at:=null;new.assigned_by:=null;return new;
  end if;
  select * into actor from public.profiles where id=auth.uid() and active and role::text in ('Admin','User');
  if actor.id is null then raise exception 'Not authorized'; end if;
  if actor.role::text<>'Admin' then
    if tg_op='INSERT' then
      if new.created_by is distinct from actor.id then raise exception 'You cannot assign this property'; end if;
    elsif (old.created_by=actor.id or old.assigned_user_id=actor.id or (old.created_by is null and old.created_by_name=actor.display_name)) is not true then
      raise exception 'You can only assign properties you added or currently handle';
    end if;
  end if;
  if new.assigned_user_id is not null then
    select * into recipient from public.profiles where id=new.assigned_user_id and active and role::text in ('Admin','User');
    if recipient.id is null then raise exception 'Choose an active staff member'; end if;
    if coalesce(recipient.mobile_number,'') !~ '^[+0-9 ()-]+$' or length(regexp_replace(coalesce(recipient.mobile_number,''),'[^0-9]','','g')) not between 7 and 15 then
      raise exception 'This user needs a valid profile mobile number before they can be assigned';
    end if;
  end if;
  new.assignment_version:=case when tg_op='INSERT' then 1 else old.assignment_version+1 end;
  new.assigned_at:=clock_timestamp();new.assigned_by:=actor.id;return new;
end;$$;
create trigger guard_property_staff_assignment before insert or update on public.properties
  for each row execute function public.guard_property_staff_assignment();
revoke all on function public.guard_property_staff_assignment() from public,anon,authenticated;

create function public.audit_property_staff_assignment() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare old_name text; new_name text; actor_name text;
begin
  select display_name into old_name from public.profiles where id=old.assigned_user_id;
  select display_name into new_name from public.profiles where id=new.assigned_user_id;
  select display_name into actor_name from public.profiles where id=auth.uid();
  perform public.log_audit_event('property','assignment',actor_name,'staff','property',new.id::text,new.ref_no,
    coalesce(old_name,'Original listing contact')||' → '||coalesce(new_name,'Original listing contact'),
    jsonb_build_object('from_user_id',old.assigned_user_id,'to_user_id',new.assigned_user_id,'from_name',old_name,'to_name',new_name,'assignment_version',new.assignment_version));
  return new;
end;$$;
create trigger audit_property_staff_assignment after update on public.properties
  for each row when(old.assigned_user_id is distinct from new.assigned_user_id)
  execute function public.audit_property_staff_assignment();
revoke all on function public.audit_property_staff_assignment() from public,anon,authenticated;

create function public.property_assignment_users() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',display_name,'phone',mobile_number) order by display_name)
    from public.profiles where active and role::text in ('Admin','User')),'[]'::jsonb);
end;$$;

create function public.assign_property_user(p_ref text,p_user uuid,p_expected_version integer) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor public.profiles; prop public.properties;
begin
  select * into actor from public.profiles where id=auth.uid() and active and role::text in ('Admin','User');
  if actor.id is null then raise exception 'Not authorized'; end if;
  select * into prop from public.properties where ref_no=upper(btrim(p_ref)) for update;
  if prop.id is null then raise exception 'Property not found'; end if;
  if actor.role::text<>'Admin' and (prop.created_by=actor.id or prop.assigned_user_id=actor.id or (prop.created_by is null and prop.created_by_name=actor.display_name)) is not true then
    raise exception 'You can only assign properties you added or currently handle';
  end if;
  if prop.assigned_user_id is distinct from p_user then
    if p_expected_version is distinct from prop.assignment_version then raise exception 'Assignment changed. Refresh the property before saving'; end if;
    update public.properties set assigned_user_id=p_user where id=prop.id returning * into prop;
  end if;
  return jsonb_build_object('userId',prop.assigned_user_id,'version',prop.assignment_version);
end;$$;
revoke all on function public.property_assignment_users(),public.assign_property_user(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.property_assignment_users(),public.assign_property_user(text,uuid,integer) to authenticated;

-- A staff handover is not an edit to published listing content and must not
-- satisfy the saved-edit prerequisite for a Data Change request.
do $$ declare definition text; needle text:='''legacy_raw'',''last_content_change_at'''; begin
  definition:=pg_get_functiondef('public.track_property_content_change()'::regprocedure);
  if position(needle in definition)=0 then raise exception 'Unexpected content-change tracker'; end if;
  execute replace(definition,needle,'''legacy_raw'',''assigned_user_id'',''assignment_version'',''assigned_at'',''assigned_by'',''last_content_change_at''');
end;$$;
notify pgrst,'reload schema';
commit;
