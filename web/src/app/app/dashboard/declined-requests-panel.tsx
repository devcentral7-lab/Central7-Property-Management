import { PropertyLink } from "@/app/app/properties/property-modal";
import { loadMyDeclinedRequests } from "@/lib/declined-requests";

const WHEN = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Colombo",
});

export async function DeclinedRequestsPanel() {
  const result = await loadMyDeclinedRequests().then(
    (data) => ({ data, error: null }),
    (error: unknown) => ({ data: null, error: error instanceof Error ? error.message : "Could not load your declined requests." }),
  );
  if (result.error) return <p role="status" className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 text-sm text-[var(--muted)]">{result.error}</p>;
  if (!result.data?.requests.length) return null;
  const { requests, total } = result.data;
  return (
    <section aria-label="Declined Requests" className="min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-4 sm:px-5">
        <h2 className="font-display text-base font-semibold">Declined Requests</h2>
        <span className="text-xs text-[var(--muted)]">{total > requests.length ? `Latest ${requests.length} of ${total}` : `${total} ${total === 1 ? "request" : "requests"}`}</span>
      </div>
      <ul className="max-h-80 divide-y divide-[var(--line)] overflow-y-auto">
        {requests.map((request) => (
          <li key={request.id} className="px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <PropertyLink refNo={request.ref_no}>{request.ref_no}</PropertyLink>
              <span className="font-medium">{request.request_action}</span>
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-[var(--danger)]">Declined</span>
            </div>
            <p className="mt-1 break-words whitespace-pre-wrap text-sm">{request.reason || "No reason provided."}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{request.declined_by_name} · {WHEN.format(new Date(request.occurred_at))}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
