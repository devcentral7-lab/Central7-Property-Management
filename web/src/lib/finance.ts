import { PAGE_SIZE } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";
import {
  agentSalesDates,
  REVENUE_TYPES,
  resolveFinanceRange,
  UUID_RE,
  type FinanceAgent,
  type AgentSales,
  type FinanceDashboard,
  type FinanceFilters,
  type FinanceInvoice,
  type FinanceInvoiceDetail,
  type FinanceInvoiceReport,
  type FinanceTargetRow,
  type MyPerformance,
  type PerformancePeriod,
  type SalesFigures,
} from "@/lib/finance-shared";
import type { DashboardRange } from "@/lib/dashboard-period";

export * from "@/lib/finance-shared";

/** Per-agent credits, aggregated in Postgres; no invoice/customer rows leave the DB. */
export async function loadAgentSales(range: DashboardRange): Promise<AgentSales[]> {
  const dates = agentSalesDates(range);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_sales_by_agent", {
    p_from: dates.from,
    p_to: dates.to,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as AgentSales[]).map(row => ({
    id: row.id,
    name: row.name,
    invoices: Number(row.invoices),
    sale: Number(row.sale),
    rental: Number(row.rental),
    other: Number(row.other),
    total: Number(row.total),
  }));
}

/** `page` is 1-based; fetch one page plus a row to detect the next page. */
export async function loadFinance(f: FinanceFilters, page = 1) {
  const supabase = await createClient();
  const skip = (page - 1) * PAGE_SIZE;
  const range = resolveFinanceRange(f);
  const agent = UUID_RE.test(f.agent) ? f.agent : null;
  const type = (REVENUE_TYPES as readonly string[]).includes(f.type) ? f.type : null;
  const status = f.status === "paid" || f.status === "outstanding" || f.status === "void" ? f.status : null;
  const q = f.q.trim().slice(0, 100) || null;

  const [dashboard, invoices, agents, years] = await Promise.all([
    supabase.rpc("finance_dashboard", {
      p_from: range.from,
      p_to: range.to,
      p_year: range.year,
      p_agent: agent,
    }),
    supabase.rpc("finance_invoice_page", {
      p_from: range.from,
      p_to: range.to,
      p_agent: agent,
      p_type: type,
      p_status: status,
      p_q: q,
      p_limit: PAGE_SIZE + 1,
      p_offset: skip,
    }),
    supabase.rpc("finance_agents"),
    supabase.rpc("finance_years"),
  ]);

  const error = dashboard.error || invoices.error || agents.error || years.error;
  if (error) throw new Error(error.message);

  const fetched = (invoices.data ?? []) as FinanceInvoice[];
  return {
    range,
    dashboard: dashboard.data as FinanceDashboard,
    invoices: fetched.slice(0, PAGE_SIZE),
    hasMoreInvoices: fetched.length > PAGE_SIZE,
    agents: (agents.data ?? []) as FinanceAgent[],
    years: (years.data ?? []) as number[],
  };
}

/** Full filtered report, from one database snapshot; independent of list pagination. */
export async function loadFinanceInvoiceReport(f: FinanceFilters) {
  const range = resolveFinanceRange(f);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_invoice_report", {
    p_from: range.from, p_to: range.to, p_agent: UUID_RE.test(f.agent) ? f.agent : null,
    p_type: (REVENUE_TYPES as readonly string[]).includes(f.type) ? f.type : null,
    p_status: ["paid", "outstanding", "void"].includes(f.status) ? f.status : null,
    p_q: f.q.trim().slice(0, 100) || null,
  });
  if (error) throw new Error(error.message);
  return { ...(data as FinanceInvoiceReport), range };
}

export async function loadFinanceAgents() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_agents");
  if (error) throw new Error(error.message);
  return (data ?? []) as FinanceAgent[];
}

export async function loadInvoice(id: string) {
  if (!UUID_RE.test(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_get_invoice", { p_id: id });
  if (error) throw new Error(error.message);
  return (data ?? null) as FinanceInvoiceDetail | null;
}

export async function loadNextInvoiceNo(date: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_next_invoice_no", { p_date: date });
  if (error) throw new Error(error.message);
  return String(data ?? "");
}

/** The signed-in staff member's own sales and target; null when no finance agent is linked to them. */
export async function loadMyPerformance(period: PerformancePeriod) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_my_performance", {
    p_from: period.from,
    p_to: period.to,
    p_year: period.year,
  });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const perf = data as MyPerformance;
  return {
    ...perf,
    ...salesFigures(perf),
    target: perf.target == null ? null : Number(perf.target),
  };
}

/** Company-wide credited sales for the admin dashboard. */
export async function loadCompanyPerformance(period: PerformancePeriod): Promise<SalesFigures> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_company_performance", {
    p_from: period.from,
    p_to: period.to,
    p_year: period.year,
  });
  if (error) throw new Error(error.message);
  return salesFigures(data as SalesFigures);
}

function salesFigures(f: SalesFigures): SalesFigures {
  return {
    sales_value: Number(f.sales_value),
    invoices: Number(f.invoices),
    quarterly: (f.quarterly ?? []).map(Number),
  };
}

export async function loadTargets(year: number) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finance_targets", { p_year: year });
  if (error) throw new Error(error.message);
  return (data ?? []) as FinanceTargetRow[];
}
