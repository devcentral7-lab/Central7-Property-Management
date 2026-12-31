-- Agent-filtered lists and totals show only the selected credited share.
-- Received amounts are allocated pro rata; original invoices remain untouched.
begin;

create or replace function public.finance_invoice_rows(
  p_from date,
  p_to date,
  p_agent uuid default null,
  p_type text default null,
  p_status text default null,
  p_q text default null,
  p_limit integer default 200,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, finance, pg_temp
as $$
declare
  v jsonb;
  q text := nullif(trim(coalesce(p_q, '')), '');
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.invoice_date desc, r.invoice_no desc), '[]'::jsonb)
  into v
  from (
    select
      b.id, b.invoice_no, b.invoice_date, b.sent_date, b.customer_name, b.details,
      b.category, b.revenue_type,
      case when p_agent is null then b.amount else own_credit.amount end as amount,
      case when p_agent is null then b.paid else coalesce(round(b.paid*own_credit.amount/nullif(b.amount,0),2),0) end as paid,
      case when p_agent is null then b.outstanding else greatest(own_credit.amount-coalesce(round(b.paid*own_credit.amount/nullif(b.amount,0),2),0),0) end as outstanding,
      b.last_paid_on,
      b.property_ref, b.voided_at,
      (
        select coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'amount', ia.amount) order by ia.amount desc), '[]'::jsonb)
        from finance.invoice_agents ia
        join finance.agents a on a.id = ia.agent_id
        where ia.invoice_id = b.id and (p_agent is null or ia.agent_id=p_agent)
      ) as agents
    from finance.invoice_balances b
    left join finance.invoice_agents own_credit on p_agent is not null and own_credit.invoice_id=b.id and own_credit.agent_id=p_agent
    where (case when p_status = 'void' then b.voided_at is not null else b.voided_at is null end)
      and b.invoice_date between p_from and p_to
      and (p_type is null or b.revenue_type = p_type)
      and (
        p_status is null or p_status = 'void'
        or (p_status = 'paid' and (case when p_agent is null then b.outstanding else greatest(own_credit.amount-coalesce(round(b.paid*own_credit.amount/nullif(b.amount,0),2),0),0) end) = 0)
        or (p_status = 'outstanding' and (case when p_agent is null then b.outstanding else greatest(own_credit.amount-coalesce(round(b.paid*own_credit.amount/nullif(b.amount,0),2),0),0) end) > 0)
      )
      and (
        p_agent is null
        or exists (
          select 1 from finance.invoice_agents ia
          where ia.invoice_id = b.id and ia.agent_id = p_agent
        )
      )
      and (
        q is null
        or b.invoice_no ilike '%' || q || '%'
        or b.customer_name ilike '%' || q || '%'
        or b.details ilike '%' || q || '%'
        or b.property_ref ilike '%' || q || '%'
      )
    order by b.invoice_date desc, b.invoice_no desc
    limit greatest(1, least(coalesce(p_limit, 200), 10001))
    offset greatest(0,coalesce(p_offset,0))
  ) r;

  return v;
end;
$$;

create or replace function public.finance_dashboard(
  p_from date,
  p_to date,
  p_year integer,
  p_agent uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, finance, pg_temp
as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  with inv as (
    select b.*,
      case when p_agent is null then b.amount
        else (select ia.amount from finance.invoice_agents ia where ia.invoice_id = b.id and ia.agent_id = p_agent)
      end as credit
    from finance.invoice_balances b
    where b.voided_at is null
      and b.invoice_date between p_from and p_to
      and (
        p_agent is null
        or exists (
          select 1 from finance.invoice_agents ia
          where ia.invoice_id = b.id and ia.agent_id = p_agent
        )
      )
  ),
  credits as (
    select ia.agent_id, i.id as invoice_id, i.revenue_type, ia.amount
    from inv i
    join finance.invoice_agents ia on ia.invoice_id = i.id
    where p_agent is null or ia.agent_id = p_agent
  ),
  agent_rows as (
    select
      a.id,
      a.name,
      a.sales_agent,
      count(distinct c.invoice_id) as invoices,
      coalesce(sum(c.amount) filter (where c.revenue_type = 'Sale'), 0) as sale,
      coalesce(sum(c.amount) filter (where c.revenue_type = 'Rental'), 0) as rental,
      coalesce(sum(c.amount) filter (where c.revenue_type not in ('Sale', 'Rental')), 0) as other,
      coalesce(sum(c.amount), 0) as total,
      t.target
    from finance.agents a
    left join credits c on c.agent_id = a.id
    left join finance.agent_targets t on t.agent_id = a.id and t.year = p_year
    where (p_agent is null or a.id = p_agent)
    group by a.id, a.name, a.sales_agent, t.target
    having count(c.invoice_id) > 0 or t.target is not null
  )
  select jsonb_build_object(
    'invoice_count', (select count(*) from inv),
    'totals', (
      select jsonb_build_object(
        'invoiced', coalesce(sum(credit), 0),
        'received', coalesce(sum(case when p_agent is null then paid else coalesce(round(paid*credit/nullif(amount,0),2),0) end), 0),
        'outstanding', coalesce(sum(case when p_agent is null then outstanding else greatest(credit-coalesce(round(paid*credit/nullif(amount,0),2),0),0) end), 0)
      )
      from inv
    ),
    'by_type', coalesce((
      select jsonb_agg(jsonb_build_object('type', t.type, 'count', coalesce(x.cnt, 0), 'amount', coalesce(x.amt, 0)) order by t.ord)
      from (values ('Sale', 1), ('Rental', 2), ('Management Fee', 3), ('Car Park', 4), ('Other', 5)) as t(type, ord)
      left join (
        select revenue_type, count(*) as cnt, sum(credit) as amt from inv group by revenue_type
      ) x on x.revenue_type = t.type
    ), '[]'::jsonb),
    'by_agent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'sales_agent', sales_agent, 'invoices', invoices,
        'sale', sale, 'rental', rental, 'other', other, 'total', total, 'target', target
      ) order by sales_agent, total desc)
      from agent_rows
    ), '[]'::jsonb),
    'by_category_year', coalesce((
      select jsonb_agg(jsonb_build_object('year', y, 'category', category, 'amount', amt) order by y desc, category)
      from (
        select extract(year from i.invoice_date)::int as y, i.category,
          sum(case when p_agent is null then i.amount else ia.amount end) as amt
        from finance.invoices i
        left join finance.invoice_agents ia on p_agent is not null and ia.invoice_id = i.id and ia.agent_id = p_agent
        where i.voided_at is null
          and (p_agent is null or ia.agent_id is not null)
        group by 1, 2
      ) s
    ), '[]'::jsonb),
    'quarterly', coalesce((
      select jsonb_agg(jsonb_build_object('agent', name, 'quarter', q, 'amount', amt) order by name, q)
      from (
        select a.name, extract(quarter from i.invoice_date)::int as q, sum(ia.amount) as amt
        from finance.invoice_agents ia
        join finance.invoices i on i.id = ia.invoice_id
        join finance.agents a on a.id = ia.agent_id
        where i.voided_at is null
          and a.sales_agent
          and extract(year from i.invoice_date)::int = p_year
          and (p_agent is null or a.id = p_agent)
        group by 1, 2
      ) s
    ), '[]'::jsonb)
  )
  into v;

  return v;
end;
$$;

-- Existing consumers keep their signature and bounded list behavior.
create or replace function public.finance_invoice_list(p_from date,p_to date,p_agent uuid default null,p_type text default null,p_status text default null,p_q text default null,p_limit integer default 200)
returns jsonb language sql stable security definer set search_path=public,finance,pg_temp as $$
  select public.finance_invoice_rows(p_from,p_to,p_agent,p_type,p_status,p_q,greatest(1,least(coalesce(p_limit,200),1000)),0)
$$;

-- True pagination avoids repeatedly downloading every previous page.
create function public.finance_invoice_page(p_from date,p_to date,p_agent uuid default null,p_type text default null,p_status text default null,p_q text default null,p_limit integer default 26,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path=public,finance,pg_temp as $$
  select public.finance_invoice_rows(p_from,p_to,p_agent,p_type,p_status,p_q,greatest(1,least(coalesce(p_limit,26),1000)),p_offset)
$$;

-- One snapshot for a complete filtered export. Never silently truncate a report.
create function public.finance_invoice_report(p_from date,p_to date,p_agent uuid default null,p_type text default null,p_status text default null,p_q text default null)
returns jsonb language plpgsql stable security definer set search_path=public,finance,pg_temp as $$
declare v_rows jsonb;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  v_rows:=public.finance_invoice_rows(p_from,p_to,p_agent,p_type,p_status,p_q,10001,0);
  if jsonb_array_length(v_rows)>10000 then raise exception 'Report exceeds 10,000 invoices. Narrow the date range or filters'; end if;
  return jsonb_build_object('invoices',v_rows,'agent_name',(select name from finance.agents where id=p_agent));
end;$$;

revoke all on function public.finance_invoice_rows(date,date,uuid,text,text,text,integer,integer) from public,anon,authenticated;
revoke all on function public.finance_invoice_list(date,date,uuid,text,text,text,integer),public.finance_invoice_page(date,date,uuid,text,text,text,integer,integer),public.finance_invoice_report(date,date,uuid,text,text,text),public.finance_dashboard(date,date,integer,uuid) from public,anon,authenticated;
grant execute on function public.finance_invoice_list(date,date,uuid,text,text,text,integer),public.finance_invoice_page(date,date,uuid,text,text,text,integer,integer),public.finance_invoice_report(date,date,uuid,text,text,text),public.finance_dashboard(date,date,integer,uuid) to authenticated;
notify pgrst,'reload schema';
commit;

