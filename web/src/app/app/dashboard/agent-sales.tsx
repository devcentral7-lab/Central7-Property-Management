import { formatLkr, type AgentSales } from "@/lib/finance-shared";

export function AgentSalesCards({ rows }: { rows: AgentSales[] }) {
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">No sales recorded in Finance for this period.</p>;
  const max = Math.max(...rows.map(row => row.total), 0);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {rows.map((agent, index) => (
        <article key={agent.id} aria-label={`Sales for ${agent.name}`} className={`min-w-0 rounded-xl border p-4 ${index === 0 ? "border-[var(--brand)]/30 bg-[var(--brand)]/[0.03]" : "border-[var(--line)] bg-[var(--card)]"}`}>
          <div className="flex items-center gap-2.5">
            <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${index === 0 ? "bg-[var(--brand)] text-white" : "bg-[var(--bg-accent)] text-[var(--ink)]"}`}>
              {agent.name.slice(0, 1).toUpperCase()}
            </span>
            <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">{agent.name}</h3>
            <span className="text-xs font-semibold tabular-nums text-[var(--muted)]">#{index + 1}</span>
          </div>
          <p className={`mt-3 break-words font-display text-2xl font-semibold tabular-nums ${index === 0 ? "text-[var(--brand)]" : "text-[var(--ink)]"}`}>{formatLkr(agent.total)}</p>
          <p className="mt-1 text-xs text-[var(--muted)]">Credited revenue · {agent.invoices.toLocaleString()} {agent.invoices === 1 ? "invoice" : "invoices"}</p>
          <div aria-hidden className="mt-3 h-1 overflow-hidden rounded-full bg-[var(--bg-accent)]">
            <div className="h-full rounded-full bg-[var(--brand)]" style={{ width: `${max ? (agent.total / max) * 100 : 0}%` }} />
          </div>
          <dl className="mt-3 space-y-2 border-t border-[var(--line)] pt-3 text-xs">
            {([['Sale', agent.sale], ['Rental', agent.rental], ['Other', agent.other]] as const).map(([label, amount]) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <dt className="text-[var(--muted)]">{label}</dt>
                <dd className="font-semibold tabular-nums">{formatLkr(amount)}</dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
    </div>
  );
}
