begin;

-- Local calendar dates include the entire To date in Sri Lanka time.
create or replace function public.dashboard_property_breakdown(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  if p_from > p_to then raise exception 'From date must be on or before To date'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('opportunity', opportunity, 'type', type, 'value', cnt) order by opportunity, type)
    from (
      select p.opportunity_type::text opportunity, p.property_type::text type, count(*) cnt
      from public.properties p
      where (p_from is null or p.created_at >= (p_from::timestamp at time zone 'Asia/Colombo'))
        and (p_to is null or p.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Colombo'))
      group by 1, 2
    ) counts
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.dashboard_property_breakdown(date, date) from public, anon, authenticated;
grant execute on function public.dashboard_property_breakdown(date, date) to authenticated;
notify pgrst, 'reload schema';
commit;
