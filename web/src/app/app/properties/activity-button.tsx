"use client";

import { useId, useState } from "react";
import { PopupDialog } from "@/components/popup-dialog";
import type { PropertyActivityEvent } from "@/lib/property-activity";
import { getPropertyHistory } from "./history-actions";
import { comparePropertyHistory } from "@/lib/property-history-order";

export type ActivityEvent = Pick<
  PropertyActivityEvent,
  "id" | "history_kind" | "action" | "actor_name" | "handled_by" | "handled_label" | "awaiting_admin" | "comment" | "occurred_at"
>;

const WHEN = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Colombo",
});

function formatWhen(value: string | null) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : WHEN.format(d);
}

export function ActivityButton({ refNo, events: initialEvents }: { refNo: string; events?: ActivityEvent[] }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"normal" | "crm">("normal");
  const id = useId();
  const [loaded, setLoaded] = useState<{ refNo: string; events: ActivityEvent[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const events = initialEvents ?? (loaded?.refNo === refNo ? loaded.events : []);
  async function showHistory() {
    setTab("normal");
    setOpen(true);
    if (initialEvents || loaded?.refNo === refNo || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await getPropertyHistory(refNo);
      if (!result.ok) setError(result.error);
      else setLoaded({ refNo, events: result.data });
    } catch { setError("Could not load history. Please try again."); }
    finally { setLoading(false); }
  }
  const groups = {
    normal: events.filter((event) => event.history_kind !== "crm").sort(comparePropertyHistory),
    crm: events.filter((event) => event.history_kind === "crm").sort(comparePropertyHistory),
  };
  const tabs = [{ key: "normal", label: "Normal" }, { key: "crm", label: "CRM" }] as const;
  const visible = groups[tab];

  return (
    <>
      <button
        type="button"
        onClick={showHistory}
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold hover:bg-[var(--bg-accent)]"
      >
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <circle cx="10" cy="10" r="7" />
          <path d="M10 6v4l2.5 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        History
        {events.length ? (
          <span className="rounded-full bg-[var(--bg-accent)] px-1.5 text-xs font-semibold text-[var(--muted)]">
            {events.length}
          </span>
        ) : null}
      </button>

      <PopupDialog open={open} onClose={() => setOpen(false)} title="History" subtitle={refNo}>
        <div role="tablist" aria-label="History type" className="flex gap-2 border-b border-[var(--line)]">
          {tabs.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`${id}-${item.key}-tab`}
              aria-label={item.label}
              aria-selected={tab === item.key}
              aria-controls={`${id}-panel`}
              tabIndex={tab === item.key ? 0 : -1}
              onClick={() => setTab(item.key)}
              onKeyDown={(event) => {
                const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
                  : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
                  : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                setTab(tabs[next].key);
                document.getElementById(`${id}-${tabs[next].key}-tab`)?.focus();
              }}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === item.key ? "border-[var(--brand)] text-[var(--brand)]" : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"}`}
            >
              {item.label}<span aria-hidden="true" className="rounded-full bg-[var(--bg-accent)] px-1.5 text-xs text-[var(--muted)]">{groups[item.key].length}</span>
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}-tab`} tabIndex={0} className="pt-4 focus:outline-none">
        {loading ? <p role="status" className="py-6 text-center text-sm text-[var(--muted)]">Loading history…</p> : error ? <div className="py-4"><p role="alert" className="text-sm text-[var(--danger)]">{error}</p><button type="button" onClick={showHistory} className="mt-3 text-sm font-semibold text-[var(--brand)]">Retry</button></div> : visible.length ? (
          <ol className="relative space-y-4 border-l border-[var(--line)] pl-5">
            {visible.map((e, i) => {
              const when = formatWhen(e.occurred_at);
              const detailLines = (e.comment ?? "")
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean);
              return (
                <li key={e.id} className="relative">
                  <span
                    aria-hidden
                    className={`absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[var(--card)] ${
                      i === 0 ? "bg-[var(--brand)]" : "bg-stone-300"
                    }`}
                  />
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-sm font-semibold">{e.action}</p>
                    {when ? <p className="text-xs text-[var(--muted)]">{when}</p> : null}
                  </div>
                  <p className="text-xs text-[var(--muted)]">
                    {e.handled_by || e.awaiting_admin ? "Requested by " : ""}
                    {e.actor_name || "—"}
                    {e.handled_by ? (
                      <>
                        {" · "}
                        {e.handled_label}{" "}
                        <span className="font-semibold text-[var(--ink)]">{e.handled_by}</span>
                      </>
                    ) : e.awaiting_admin ? (
                      " · Waiting for an admin"
                    ) : null}
                  </p>
                  {detailLines.length ? (
                    <div className="mt-1.5 space-y-1.5">
                      {detailLines.map((line, idx) => (
                        <p
                          key={`${e.id}-${idx}`}
                          className="rounded-lg bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
                        >
                          {line}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="py-6 text-center text-sm text-[var(--muted)]">{tab === "crm" ? "No CRM activity yet." : "No normal activity yet."}</p>
        )}
        </div>
      </PopupDialog>
    </>
  );
}
