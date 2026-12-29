-- Small, admin-only aggregate for the dashboard. Never transfer invoice details.
begin;

create or replace function public.finance_sales_by_agent(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer
set search_path = public, finance
as $$
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  if p_to is null or (p_from is not null and p_to < p_from) then
    raise exception 'Invalid sales range';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.total desc, r.name, r.id)
    from (
      select a.id, a.name, count(distinct i.id) as invoices,
        coalesce(sum(ia.amount) filter (where i.revenue_type = 'Sale'), 0) as sale,
        coalesce(sum(ia.amount) filter (where i.revenue_type = 'Rental'), 0) as rental,
        coalesce(sum(ia.amount) filter (where i.revenue_type not in ('Sale', 'Rental')), 0) as other,
        sum(ia.amount) as total
      from finance.invoice_agents ia
      join finance.invoices i on i.id = ia.invoice_id
      join finance.agents a on a.id = ia.agent_id
      where i.voided_at is null
        and (p_from is null or i.invoice_date >= p_from)
        and i.invoice_date <= p_to
      group by a.id, a.name
    ) r
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.finance_sales_by_agent(date, date) from public, anon, authenticated;
grant execute on function public.finance_sales_by_agent(date, date) to authenticated;

commit;
