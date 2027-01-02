import { requireProfile } from "@/lib/auth";
import { Suspense } from "react";
import { loadAdminAnalytics } from "@/lib/analytics";
import { colomboYear, parseDashboardRange } from "@/lib/dashboard-period";
import {
  loadAgentSales,
  loadCompanyPerformance,
  loadMyPerformance,
  performanceYears,
  resolvePerformancePeriod,
} from "@/lib/finance";
import { loadSocialManagerDashboard } from "@/lib/social-dashboard";
import { loadUserDashboard } from "@/lib/user-dashboard";
import { AdminDashboard, CompanySalesSection } from "@/app/app/dashboard/admin-dashboard";
import { AgentSalesCards } from "@/app/app/dashboard/agent-sales";
import { SocialManagerDashboard } from "@/app/app/dashboard/social-manager-dashboard";
import { UserDashboard } from "@/app/app/dashboard/user-dashboard";
import type { AgentSales, PerformancePeriod, SalesFigures } from "@/lib/finance-shared";

async function DeferredCompanySales({ result, period }: { result: Promise<{ figures: SalesFigures | null; error: string | null }>; period: PerformancePeriod }) {
  return <CompanySalesSection sales={{ ...await result, period, years: performanceYears(period.year) }} />;
}
async function DeferredAgentSales({ result }: { result: Promise<{ rows: AgentSales[] | null; error: string | null }> }) {
  const data = await result;
  return data.rows ? <AgentSalesCards rows={data.rows} /> : <p role="alert" className="text-sm text-[var(--muted)]">{data.error}</p>;
}

export default async function AppHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await requireProfile({ allowSocialManager: true });
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  if (profile.role === "Social Media Manager") {
    const range = parseDashboardRange(first(sp.period), first(sp.year), colomboYear());
    const result = await loadSocialManagerDashboard(range).then(
      (data) => ({ data, error: null }),
      (e: unknown) => ({
        data: null,
        error: e instanceof Error ? e.message : "Could not load social activity.",
      }),
    );
    if (!result.data) {
      return (
        <div>
          <h1 className="font-display text-3xl font-semibold text-[var(--brand-deep)]">
            Welcome Back, {profile.display_name}
          </h1>
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
            {result.error}
          </p>
        </div>
      );
    }
    return <SocialManagerDashboard name={profile.display_name} data={result.data} />;
  }

  if (profile.role === "Admin") {
    const view = first(sp.view) === "visuals" ? "visuals" : "stats";
    const range = parseDashboardRange(first(sp.period), first(sp.year), colomboYear());
    const salesPeriod = resolvePerformancePeriod({
      from: first(sp.sales_from),
      to: first(sp.sales_to),
      month: first(sp.sales_month),
      year: first(sp.sales_year),
    }, "year-to-date");
    const analytics = loadAdminAnalytics(range, { from: first(sp.breakdown_from), to: first(sp.breakdown_to), status: first(sp.breakdown_status) }).then(
        (data) => ({ data, error: null }),
        (e: unknown) => ({
          data: null,
          error: e instanceof Error ? e.message : "Could not load analytics.",
        }),
      );
    const companySales = loadCompanyPerformance(salesPeriod).then(
        (figures) => ({ figures, error: null }),
        () => ({ figures: null, error: "Could not load company sales right now." }),
      );
    const agentSales = view === "stats" ? loadAgentSales(range).then(
        (rows) => ({ rows, error: null }),
        () => ({ rows: null, error: "Could not load agent sales right now." }),
      ) : Promise.resolve({ rows: [] as AgentSales[], error: null });
    const result = await analytics;
    if (result.data) {
      return (
        <AdminDashboard
          data={result.data}
          view={view}
          agentSalesContent={<Suspense fallback={<p className="animate-pulse text-sm text-[var(--muted)]">Loading agent sales…</p>}><DeferredAgentSales result={agentSales} /></Suspense>}
          salesContent={<Suspense fallback={<p className="animate-pulse rounded-2xl bg-[var(--card)] p-5 text-sm text-[var(--muted)]">Loading overall performance…</p>}><DeferredCompanySales result={companySales} period={salesPeriod} /></Suspense>}
        />
      );
    }
    return (
      <div>
        <h1 className="font-display text-3xl font-semibold text-[var(--brand-deep)]">
          Operations Overview
        </h1>
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
          {result.error}
        </p>
      </div>
    );
  }

  const param = (key: string) => {
    const v = sp[key];
    return Array.isArray(v) ? v[0] : v;
  };
  const period = resolvePerformancePeriod({
    from: param("from"),
    to: param("to"),
    month: param("month"),
    year: param("year"),
  });
  const years = performanceYears(period.year);

  const [result, performance] = await Promise.all([
    loadUserDashboard().then(
      (data) => ({ data, error: null }),
      (e: unknown) => ({
        data: null,
        error: e instanceof Error ? e.message : "Could not load your dashboard.",
      }),
    ),
    loadMyPerformance(period).then(
      (data) => ({ data, error: null }),
      () => ({ data: null, error: "Could not load your sales figures right now." }),
    ),
  ]);

  if (!result.data) {
    return (
      <div>
        <h1 className="font-display text-3xl font-semibold text-[var(--brand-deep)]">
          Welcome Back, {profile.display_name}
        </h1>
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--danger)]">
          {result.error}
        </p>
      </div>
    );
  }

  return (
    <UserDashboard
      name={profile.display_name}
      data={result.data}
      performance={{ ...performance, period, years }}
    />
  );
}
