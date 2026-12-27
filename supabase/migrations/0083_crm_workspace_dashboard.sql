-- A compact admin-only dashboard; no full CRM/history payloads leave the database.
begin;
create function public.crm_dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare today_start timestamptz:=(date_trunc('day',now() at time zone 'Asia/Colombo') at time zone 'Asia/Colombo'); result jsonb;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  with counts as (
    select count(*) as total,
      count(*) filter(where inquiry_status='Active') as active,
      count(*) filter(where inquiry_status='On Hold') as on_hold,
      count(*) filter(where inquiry_status='Closed') as closed,
      count(*) filter(where inquiry_status='Lost') as lost,
      count(*) filter(where stage='closed_won') as won
    from public.crm_cases where stage<>'call'
  ) select jsonb_build_object(
    'clients',(select count(*) from public.crm_clients),
    'inquiries',counts.total,'active',counts.active,'onHold',counts.on_hold,'closed',counts.closed,'lost',counts.lost,'won',counts.won,
    'callsToday',(select count(*) from public.crm_calls where called_at>=today_start and called_at<today_start+interval '1 day' and status<>'cancelled'),
    'upcomingCount',(select count(*) from public.crm_appointments where status='scheduled' and scheduled_at>=now()),
    'recentInquiries',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select id,title,customer_name,inquiry_status,priority,updated_at from public.crm_cases
      where stage<>'call' order by updated_at desc,id limit 5
    ) r),'[]'::jsonb),
    'appointments',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select a.id,a.case_id,c.customer_name,o.label,a.scheduled_at,a.status
      from public.crm_appointments a join public.crm_cases c on c.id=a.case_id join public.crm_options o on o.id=a.option_id
      where a.status='scheduled' and a.scheduled_at>=now() order by a.scheduled_at,a.id limit 5
    ) r),'[]'::jsonb),
    'visits',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select a.id,a.case_id,c.customer_name,o.label,a.scheduled_at,a.completed_at
      from public.crm_appointments a join public.crm_cases c on c.id=a.case_id join public.crm_options o on o.id=a.option_id
      where a.status='completed' order by coalesce(a.completed_at,a.scheduled_at) desc,a.id limit 5
    ) r),'[]'::jsonb)
  ) into result from counts;
  return result;
end;$$;
revoke all on function public.crm_dashboard_summary() from public,anon,authenticated;
grant execute on function public.crm_dashboard_summary() to authenticated;
notify pgrst,'reload schema';
commit;
