-- Aggregate in Postgres instead of transferring complete inventories to Next.js.
begin;

create function public.property_lookup_snapshot() returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'first_created_at',(select min(created_at) from public.properties),
    'curated_cities',(select value from public.app_settings where key='cities'),
    'used_cities',coalesce((select jsonb_agg(city order by city) from (select distinct city from public.properties where city is not null and btrim(city)<>'') c),'[]'::jsonb),
    'form_lists',coalesce((select jsonb_agg(jsonb_build_object('key',key,'value',value)) from public.app_settings where key in
      ('amenities_list','contact_types','opportunity_types','property_types','furnished_list','currencies','status_list','social_media_platforms','status_change_options')),'[]'::jsonb),
    'complexes',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'location',location) order by name) from public.apartment_complexes),'[]'::jsonb),
    'creators',coalesce((select jsonb_agg(name order by name) from (select distinct created_by_name name from public.properties where nullif(btrim(created_by_name),'') is not null) n),'[]'::jsonb)
  );
$$;
-- This shared snapshot contains only dropdown metadata, never contacts or records.
-- Read through the server cache; it is not an anonymous/authenticated API endpoint.
revoke all on function public.property_lookup_snapshot() from public,anon,authenticated;
grant execute on function public.property_lookup_snapshot() to service_role;

create function public.my_dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare v_name text; v_id uuid:=auth.uid(); v_month timestamptz;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  select display_name into v_name from public.profiles where id=v_id;
  v_month:=date_trunc('month',now() at time zone 'Asia/Colombo') at time zone 'Asia/Colombo';
  return jsonb_build_object(
    'totals',(select jsonb_build_object('total',count(*),'addedThisMonth',count(*) filter(where created_at>=v_month),'addedLast30',count(*) filter(where created_at>=now()-interval '30 days')) from public.properties where created_by_name=v_name),
    'byStatus',coalesce((select jsonb_agg(jsonb_build_object('name',status,'count',n)) from (select status,count(*) n from public.properties where created_by_name=v_name group by status) s),'[]'::jsonb),
    'byType',coalesce((select jsonb_agg(jsonb_build_object('name',property_type,'count',n)) from (select property_type,count(*) n from public.properties where created_by_name=v_name group by property_type) s),'[]'::jsonb),
    'byOpportunity',coalesce((select jsonb_agg(jsonb_build_object('name',opportunity_type,'count',n)) from (select opportunity_type,count(*) n from public.properties where created_by_name=v_name group by opportunity_type) s),'[]'::jsonb),
    'ikmanPending',(select count(*) from public.ikman_republish_items where status='pending_owner' and (owner_id=v_id or owner_name=v_name)),
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select id,ref_no,created_at,property_type,opportunity_type,city,status,currency,price_total from public.properties where created_by_name=v_name order by created_at desc limit 6) r),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(to_jsonb(e) order by e.occurred_at desc) from (select id,ref_no,action,comment,occurred_at from public.property_status_events where actor_name=v_name and archived_at is null order by occurred_at desc limit 8) e),'[]'::jsonb)
  );
end;$$;
revoke all on function public.my_dashboard_summary() from public,anon,authenticated;
grant execute on function public.my_dashboard_summary() to authenticated;

create function public.my_request_task_counts() returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  return coalesce((select jsonb_object_agg(status,n) from (select status,count(*) n from public.change_request_tasks where requester_id=auth.uid() group by status) s),'{}'::jsonb);
end;$$;
revoke all on function public.my_request_task_counts() from public,anon,authenticated;
grant execute on function public.my_request_task_counts() to authenticated;

create function public.admin_dashboard_bundle(p_from timestamptz,p_to timestamptz,p_past_year boolean default false) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare v_buckets jsonb;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_from is null or p_to is null or p_to<p_from then raise exception 'Invalid dashboard range'; end if;
  if p_past_year then
    select jsonb_build_object(
      'monthly_by_agent',coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'agent',agent,'value',n)) from
        (select to_char(created_at at time zone 'Asia/Colombo','YYYY-MM') bucket,coalesce(nullif(btrim(created_by_name),''),'(Unassigned)') agent,count(*) n
         from public.properties where created_at>=p_from and created_at<p_to group by 1,2) m),'[]'::jsonb),
      'daily_by_agent',coalesce((select jsonb_agg(jsonb_build_object('bucket',bucket,'agent',agent,'value',n)) from
        (select to_char(created_at at time zone 'Asia/Colombo','DD') bucket,coalesce(nullif(btrim(created_by_name),''),'(Unassigned)') agent,count(*) n
         from public.properties where created_at>=p_from and created_at<p_to and extract(month from created_at at time zone 'Asia/Colombo')=12 group by 1,2) d),'[]'::jsonb)
    ) into v_buckets;
  end if;
  return jsonb_build_object(
    'kpi',(select to_jsonb(k) from public.inventory_kpi_counts() k limit 1),
    'counts',coalesce((select jsonb_agg(to_jsonb(c)) from public.dashboard_listing_counts() c),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(to_jsonb(d)) from public.listings_created_by_day(p_from,p_to) d),'[]'::jsonb),
    'creators',coalesce((select jsonb_agg(to_jsonb(c)) from public.listings_by_creator(p_from,p_to,8) c),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(e)) from public.status_event_action_counts(p_from,p_to,array['Drop','Lost','Closed','Republish']::text[]) e),'[]'::jsonb),
    'socialOpen',(select count(*) from public.social_media_queue where approved_at is not null and completed_at is null),
    'republishOpen',(select count(*) from public.republish_queue where completed_at is null),
    'overview',public.admin_company_overview(p_from,p_to),
    'agents',coalesce((select jsonb_agg(to_jsonb(a)) from public.listings_by_creator_contact(p_from,p_to,12) a),'[]'::jsonb),
    'breakdown',public.dashboard_inventory_breakdowns(11),
    'details',public.admin_dashboard_details(p_from,p_to),
    'pastYearBuckets',v_buckets,
    'ikmanPending',(select count(*) from public.ikman_republish_items where status='pending_owner'),
    'ikmanReady',(select count(*) from public.ikman_republish_items where status='approved_by_owner')
  );
end;$$;
revoke all on function public.admin_dashboard_bundle(timestamptz,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.admin_dashboard_bundle(timestamptz,timestamptz,boolean) to authenticated;

create function public.admin_city_counts() returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return coalesce((select jsonb_agg(to_jsonb(c)) from
    (select city,status::text,opportunity_type::text,property_type::text,count(*)::int count from public.properties group by city,status,opportunity_type,property_type) c),'[]'::jsonb);
end;$$;
revoke all on function public.admin_city_counts() from public,anon,authenticated;
grant execute on function public.admin_city_counts() to authenticated;

create function public.social_dashboard_queue_summary() returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_staff() or not public.can_access_social_media_queue() then raise exception 'Not authorized'; end if;
  return (select jsonb_build_object('first_done',min(completed_at),'first_approved',min(approved_at),
    'pendingPublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action in ('Publish','New Ad Published')),
    'pendingRepublish',count(*) filter(where approved_at is not null and completed_at is null and approved_action='Republish'),
    'pendingOther',count(*) filter(where approved_at is not null and completed_at is null and coalesce(approved_action,'') not in ('Publish','New Ad Published','Republish')),
    'doneTotal',count(*) filter(where approved_at is not null and completed_at is not null)) from public.social_media_queue);
end;$$;
revoke all on function public.social_dashboard_queue_summary() from public,anon,authenticated;
grant execute on function public.social_dashboard_queue_summary() to authenticated;

notify pgrst,'reload schema';
commit;
