import Link from "next/link";
import type { CrmDashboardData } from "@/lib/crm-dashboard";
import { crmDate } from "@/lib/crm";

const panel = "min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]";
const inquiryHref = (id: string, step = "overview") => `/app/crm?view=list&tab=inquiries&inquiry=${encodeURIComponent(id)}&step=${step}`;
const newCall = "/app/crm?view=list&tab=calls&new=call";
const tones: Record<string, string> = {
  Active: "bg-emerald-50 text-emerald-800", "On Hold": "bg-amber-50 text-amber-800",
  Closed: "bg-stone-100 text-stone-700", Lost: "bg-red-50 text-[var(--brand-deep)]",
  Completed: "bg-emerald-50 text-emerald-800",
};

function Status({ value }: { value: string }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[value] ?? tones.Closed}`}>{value}</span>;
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-12 text-center text-sm text-[var(--muted)]">{children}</p>;
}
function PanelHeader({ title, href }: { title: string; href: string }) {
  return <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
    <h2 className="font-display text-base font-semibold">{title}</h2>
    <Link href={href} prefetch={false} className="text-xs font-semibold text-[var(--brand-deep)] hover:underline">View all →</Link>
  </div>;
}

export function CrmDashboard({ name, data }: { name: string; data: CrmDashboardData }) {
  const closedTotal = data.closed + data.lost;
  const successRate = closedTotal ? Math.round(data.won / closedTotal * 100) : 0;
  const statuses = [
    { name: "Active", value: data.active, color: "bg-emerald-600" },
    { name: "On Hold", value: data.onHold, color: "bg-amber-500" },
    { name: "Closed", value: data.closed, color: "bg-[var(--sidebar)]" },
    { name: "Lost", value: data.lost, color: "bg-[var(--brand)]" },
  ];
  const metrics = [
    { label: "Total clients", value: data.clients.toLocaleString(), detail: "Client relationships", href: "/app/crm?view=list&tab=all", icon: "users" },
    { label: "Active inquiries", value: data.active.toLocaleString(), detail: `${data.inquiries.toLocaleString()} inquiries in total`, href: "/app/crm?view=list&tab=inquiries", icon: "folder" },
    { label: "Calls today", value: data.callsToday.toLocaleString(), detail: "Recorded and scheduled", href: "/app/crm?view=list&tab=calls", icon: "phone" },
    { label: "Upcoming viewings", value: data.upcomingCount.toLocaleString(), detail: "Scheduled appointments", href: "/app/crm?view=list&tab=appointments", icon: "calendar" },
    { label: "Success rate", value: `${successRate}%`, detail: `${data.won} successful · ${closedTotal} closed`, href: "/app/crm?view=list&tab=closed", icon: "check" },
  ];
  const iconPaths: Record<string, string> = {
    users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
    folder: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
    phone: "M8 3H5a2 2 0 0 0-2 2c0 8.8 7.2 16 16 16a2 2 0 0 0 2-2v-3l-5-2-2 2a12 12 0 0 1-6-6l2-2-2-5Z",
    calendar: "M7 3v4m10-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
    check: "m7 12 3 3 7-7M21 12a9 9 0 1 1-9-9",
  };
  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="mb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--brand)]">Client relationships</p>
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Welcome back, {name}</h1>
        <p className="mt-1.5 text-sm text-[var(--muted)]">Your client relationships, calls and viewings at a glance.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/app/crm?view=calendar" prefetch={false} className="rounded-full border border-[var(--line)] bg-white px-4 py-2.5 text-sm font-semibold hover:bg-[var(--bg-accent)]">Open Calendar</Link>
        <Link href={newCall} prefetch={false} className="rounded-full bg-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[var(--brand-deep)]">+ Record Call</Link>
      </div>
    </header>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {metrics.map((metric) => <Link key={metric.label} href={metric.href} prefetch={false} className={`${panel} group p-5 transition hover:border-[var(--brand)]/30 hover:shadow-sm`}>
        <span className="mb-4 flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand)]/[0.07] text-[var(--brand)]">
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4"><path strokeLinecap="round" strokeLinejoin="round" d={iconPaths[metric.icon]} /></svg>
        </span>
        <p className="text-xs font-medium text-[var(--muted)]">{metric.label}</p>
        <p className="mt-1.5 font-display text-3xl font-semibold tracking-tight tabular-nums">{metric.value}</p>
        <p className="mt-2 text-[11px] text-[var(--muted)]">{metric.detail}</p>
      </Link>)}
    </div>

    <div className="grid gap-5 xl:grid-cols-2">
      <section className={panel}>
        <PanelHeader title="Inquiry Status" href="/app/crm?view=list&tab=inquiries" />
        <div className="space-y-5 p-5 sm:p-6">
          {statuses.map((status) => {
            const percent = data.inquiries ? Math.round(status.value / data.inquiries * 100) : 0;
            return <div key={status.name}>
              <div className="mb-2 flex items-center justify-between text-sm"><span className="font-medium">{status.name}</span><span className="text-xs tabular-nums text-[var(--muted)]">{status.value.toLocaleString()} <span className="mx-1.5 text-[var(--line)]">·</span> {percent}%</span></div>
              <div role="meter" aria-label={`${status.name} inquiries`} aria-valuenow={status.value} aria-valuemin={0} aria-valuemax={Math.max(1, data.inquiries)} className="h-2 overflow-hidden rounded-full bg-[var(--bg-accent)]"><div className={`h-full rounded-full ${status.color}`} style={{ width: `${percent}%` }} /></div>
            </div>;
          })}
          <p className="border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]">{data.inquiries.toLocaleString()} total inquiries</p>
        </div>
      </section>
      <section className={panel}>
        <PanelHeader title="Recent Inquiries" href="/app/crm?view=list&tab=inquiries" />
        {data.recentInquiries.length ? <ul className="divide-y divide-[var(--line)]">{data.recentInquiries.map((inquiry) => <li key={inquiry.id}>
          <Link href={inquiryHref(inquiry.id)} prefetch={false} className="flex items-start gap-3 px-5 py-4 hover:bg-[var(--bg)]/60">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg)] text-xs font-semibold text-[var(--brand-deep)]">{inquiry.customer_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</span>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{inquiry.title}</p><p className="mt-1 truncate text-xs text-[var(--muted)]">{inquiry.customer_name} · {crmDate(inquiry.updated_at)}</p></div>
            <Status value={inquiry.inquiry_status} />
          </Link>
        </li>)}</ul> : <Empty>No inquiries yet.</Empty>}
      </section>
      <section className={panel}>
        <PanelHeader title="Upcoming Appointments" href="/app/crm?view=list&tab=appointments" />
        {data.appointments.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="bg-[var(--bg)]/60 text-[10px] uppercase tracking-wider text-[var(--muted)]"><tr><th className="px-5 py-3 font-semibold">Client / Property</th><th className="px-5 py-3 font-semibold">Date & Time</th></tr></thead>
          <tbody className="divide-y divide-[var(--line)]">{data.appointments.map((appointment) => <tr key={appointment.id} className="hover:bg-[var(--bg)]/60"><td className="px-5 py-4"><Link href={inquiryHref(appointment.case_id, "appointments")} prefetch={false} className="font-semibold hover:text-[var(--brand)]">{appointment.customer_name}</Link><p className="mt-1 text-xs text-[var(--muted)]">{appointment.label}</p></td><td className="whitespace-nowrap px-5 py-4 text-xs text-[var(--muted)]">{crmDate(appointment.scheduled_at)}</td></tr>)}</tbody>
        </table></div> : <Empty>No upcoming appointments.</Empty>}
      </section>
      <section className={panel}>
        <PanelHeader title="Recent Property Visits" href="/app/crm?view=list&tab=appointments" />
        {data.visits.length ? <ul className="divide-y divide-[var(--line)]">{data.visits.map((visit) => <li key={visit.id}><Link href={inquiryHref(visit.case_id, "appointments")} prefetch={false} className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg)]/60"><div className="min-w-0"><p className="truncate text-sm font-semibold">{visit.customer_name}</p><p className="mt-1 text-xs text-[var(--muted)]">{visit.label} · {crmDate(visit.completed_at ?? visit.scheduled_at)}</p></div><Status value="Completed" /></Link></li>)}</ul> : <Empty>No completed visits yet.</Empty>}
      </section>
    </div>
  </div>;
}
