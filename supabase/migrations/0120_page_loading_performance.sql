-- Evaluate row-independent identity checks once per statement, preserving every
-- policy's roles, command, permissive/restrictive mode and ownership predicate.
begin;
do $$
declare r record; v_expr text; v_new text; v_clause text; v_function text;
begin
  for r in select schemaname,tablename,policyname,qual,with_check from pg_policies where schemaname='public' loop
    v_clause:='';
    foreach v_expr in array array[r.qual,r.with_check] loop
      v_new:=v_expr;
      foreach v_function in array array['is_staff','is_admin','is_social_media_manager','can_access_social_media_queue','current_display_name'] loop
        -- Already optimized policies are left untouched on a repeated run.
        if v_new is not null and v_new !~ ('SELECT\s+(public\.)?'||v_function||'\(') then
          v_new:=regexp_replace(v_new,'\m(public\.)?'||v_function||'\(\)','(SELECT public.'||v_function||'())','g');
        end if;
      end loop;
      if v_new is not null and v_new !~ 'SELECT\s+auth\.uid\(' then
        v_new:=regexp_replace(v_new,'\mauth\.uid\(\)','(SELECT auth.uid())','g');
      end if;
      if v_expr is not null then
        if v_clause='' and r.qual is not null then v_clause:=' USING ('||v_new||')';
        else v_clause:=v_clause||' WITH CHECK ('||v_new||')'; end if;
      end if;
    end loop;
    if v_clause<>'' then execute format('ALTER POLICY %I ON %I.%I%s',r.policyname,r.schemaname,r.tablename,v_clause); end if;
  end loop;
end;$$;

create index if not exists properties_status_created_at_idx on public.properties(status,created_at desc);
create index if not exists properties_complex_link_idx on public.properties(apartment_complex_id) where apartment_complex_id is not null;

create function public.admin_approval_counts() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_social jsonb; v_data bigint; v_ikman bigint; v_total bigint;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  select jsonb_build_object('new_ads',count(*) filter(where approved_action in ('Publish','New Ad Published')),
    'republish',count(*) filter(where approved_action='Republish')),count(*) into v_social,v_total
    from public.social_media_queue where approved_at is null and completed_at is null
      and approved_action not in ('Drop','Lost','Closed') and requested_platforms<>'{}';
  select count(*) into v_data from public.property_status_events where action='Data Change' and archived_at is null and resolved_at is null;
  select count(*) into v_ikman from public.ikman_republish_items where status='approved_by_owner';
  return v_social||jsonb_build_object('data_change',v_data,'ikman',v_ikman,'all',v_total+v_data+v_ikman);
end;$$;

create function public.ikman_history_status_counts() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return (select coalesce(jsonb_object_agg(status,n),'{}') from (
    select status,count(*) n from public.ikman_republish_items group by status
  ) s);
end;$$;

create function public.complex_listing_counts() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_staff() or public.is_social_media_manager() then raise exception 'Staff only'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (
    select apartment_complex_id,count(*) listing_count from public.properties where apartment_complex_id is not null group by apartment_complex_id
  ) r);
end;$$;
revoke all on function public.admin_approval_counts(),public.ikman_history_status_counts(),public.complex_listing_counts() from public,anon,authenticated;
grant execute on function public.admin_approval_counts(),public.ikman_history_status_counts(),public.complex_listing_counts() to authenticated;
notify pgrst,'reload schema';
commit;
