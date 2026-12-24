"use client";

import { useEffect, useRef, useState } from "react";
import { crmDateInput, crmDay, crmMonth, crmWeek, shiftCrmDay, type CrmCalendarData, type CrmCalendarEvent, type CrmCalendarView } from "@/lib/crm";
import { getCrmCalendar } from "./actions";

const dateLabel = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "Asia/Colombo", ...options });
const timeLabel = (time: string) => new Date(`2000-01-01T${time}:00Z`).toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: true });
const tones = {
  call: "border-[var(--brand)]/20 bg-rose-50 text-[var(--brand-deep)]",
  appointment: "border-sky-200 bg-sky-50 text-sky-900",
  follow_up: "border-amber-200 bg-amber-50 text-amber-900",
};
const eventKinds = [["call", "Calls"], ["follow_up", "Follow-ups"], ["appointment", "Viewings"]] as const;

export function CrmCalendar({ initialDay, today, initialData, initialError, refreshToken, onAddCall, onOpen, onDayChange }: {
  initialDay: string; today: string; initialData: CrmCalendarData; refreshToken: number;
  initialError?: string | null;
  onAddCall: (localTime: string) => void; onOpen: (event: CrmCalendarEvent) => void; onDayChange: (day: string) => void;
}) {
  const [day, setDay] = useState(initialDay);
  const [view, setView] = useState<CrmCalendarView>("day");
  const [retry, setRetry] = useState(0);
  const week = crmWeek(day);
  const monthDays = crmMonth(day);
  const period = view === "month" ? "month" : "week";
  const anchor = period === "month" ? `${day.slice(0, 7)}-01` : week[0];
  const requestKey = `${period}:${anchor}:${refreshToken}:${retry}`;
  const [result, setResult] = useState({ key: `week:${crmWeek(initialDay)[0]}:${refreshToken}:0`, data: initialData, error: initialError ?? null });
  const loading = result.key !== requestKey;
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    getCrmCalendar(anchor, period).then((response) => {
      if (active) setResult({ key: requestKey, data: response.ok ? response.data : { events: [], truncated: false }, error: response.ok ? null : response.error });
    }).catch(() => {
      if (active) setResult({ key: requestKey, data: { events: [], truncated: false }, error: "Could not load the calendar. Please retry." });
    });
    return () => { active = false; };
  }, [anchor, period, requestKey]);
  useEffect(() => { grid.current?.scrollTo({ top: 8 * 84, behavior: "instant" }); }, [view, day]);

  function chooseDay(value: string) {
    setDay(value); onDayChange(value);
  }
  function openDay(value: string) {
    chooseDay(value); setView("day");
  }
  function movePeriod(offset: number) {
    if (view !== "month") return chooseDay(shiftCrmDay(day, offset * (view === "week" ? 7 : 1)));
    const date = new Date(`${day.slice(0, 7)}-01T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + offset);
    chooseDay(date.toISOString().slice(0, 10));
  }

  const visibleDays = view === "month" ? monthDays : view === "day" ? [day] : week;
  const visibleEvents = loading ? [] : result.data.events.filter((event) => visibleDays.includes(crmDay(event.at)));
  const liveEvents = visibleEvents.filter((event) => event.status !== "cancelled");
  const slots = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  const slotEvents = new Map<string, CrmCalendarEvent[]>();
  const dayEvents = new Map<string, CrmCalendarEvent[]>();
  for (const event of visibleEvents) {
    const local = crmDateInput(event.at);
    const slot = `${local.slice(0, 13)}:${Number(local.slice(14, 16)) >= 30 ? "30" : "00"}`;
    slotEvents.set(slot, [...(slotEvents.get(slot) ?? []), event]);
    const eventDay = local.slice(0, 10);
    dayEvents.set(eventDay, [...(dayEvents.get(eventDay) ?? []), event]);
  }

  function eventButton(event: CrmCalendarEvent, compact = false) {
    const time = crmDateInput(event.at).slice(11, 16);
    return <button key={event.id} onClick={() => onOpen(event)} title={`${time} · ${event.customer_name} · ${event.label} · ${event.status.replaceAll("_", " ")}`}
      className={`pointer-events-auto block w-full min-w-0 rounded-lg border text-left transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-[var(--brand)] ${compact ? "px-2 py-1.5" : "px-2.5 py-2 shadow-sm"} ${tones[event.kind]} ${event.status === "cancelled" ? "opacity-50 line-through" : ""}`}>
      <p className="truncate text-xs font-semibold">{compact ? <span className="mr-1 font-normal opacity-70">{time}</span> : null}{event.customer_name}{!compact ? <span className="ml-2 text-[10px] font-normal opacity-70">{time}</span> : null}</p>
      <p className="mt-0.5 truncate text-[11px] opacity-80">{event.label} · {event.status.replaceAll("_", " ")}</p>
    </button>;
  }

  return <section className="min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-white shadow-sm">
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--line)] p-4 sm:p-5">
      <div><h2 className="font-display text-xl font-semibold">{dateLabel(day, { month: "long", year: "numeric" })}</h2><p className="mt-1 text-xs text-[var(--muted)]">{view === "day" ? dateLabel(day, { weekday: "long", day: "numeric", month: "short" }) : view === "week" ? `${dateLabel(week[0], { day: "numeric", month: "short" })} – ${dateLabel(week[6], { day: "numeric", month: "short" })}` : "Month overview"} · Sri Lanka time</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="rounded-lg border border-[var(--line)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg)]" onClick={() => chooseDay(today)}>Today</button>
        <div className="flex gap-1">
          <button aria-label="Previous calendar period" className="h-9 w-9 rounded-lg border border-[var(--line)] hover:bg-[var(--bg)]" onClick={() => movePeriod(-1)}>‹</button>
          <button aria-label="Next calendar period" className="h-9 w-9 rounded-lg border border-[var(--line)] hover:bg-[var(--bg)]" onClick={() => movePeriod(1)}>›</button>
        </div>
        <input aria-label="Calendar date" type="date" value={day} onChange={(event) => { if (event.target.value) chooseDay(event.target.value); }} className="min-w-0 rounded-lg border border-[var(--line)] bg-white px-2 py-2 text-xs" />
        <div className="flex rounded-lg bg-[var(--bg)] p-1" aria-label="Calendar view">{(["day", "week", "month"] as const).map((mode) => <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)} className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${view === mode ? "bg-white text-[var(--brand-deep)] shadow-sm" : "text-[var(--muted)]"}`}>{mode}</button>)}</div>
      </div>
    </header>
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-[var(--line)] bg-stone-50/60 px-4 py-3 text-xs sm:px-5">
      <div className="flex flex-wrap gap-3">{eventKinds.map(([kind, label]) => <span key={kind} className="whitespace-nowrap text-[var(--muted)]"><strong className="mr-1 font-semibold tabular-nums text-[var(--ink)]">{loading ? "…" : liveEvents.filter((event) => event.kind === kind).length}</strong>{label}</span>)}</div>
    </div>
    {view === "day" ? <div className="grid grid-cols-7 border-b border-[var(--line)] px-2 py-2 sm:px-5">
      {week.map((value) => <button key={value} aria-label={`Show day ${value}`} aria-pressed={day === value} onClick={() => chooseDay(value)} className={`mx-auto flex w-10 flex-col items-center gap-1 rounded-xl py-2 text-xs ${day === value ? "bg-[var(--brand)] text-white" : value === today ? "bg-rose-50 text-[var(--brand-deep)]" : "text-[var(--muted)] hover:bg-[var(--bg)]"}`}>
        <span className="text-[10px] uppercase">{dateLabel(value, { weekday: "short" })}</span><span className="text-base font-semibold">{Number(value.slice(-2))}</span>
      </button>)}
    </div> : null}
    {!loading && result.error ? <p role="alert" className="bg-red-50 px-4 py-3 text-sm text-[var(--danger)]">{result.error} <button className="font-semibold underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></p> : null}
    {!loading && result.data.truncated ? <p className="bg-amber-50 px-4 py-2 text-xs text-amber-900">This period has more than 500 events of one type. Only the first 500 of each type are shown. Switch to Day or Week for a smaller period.</p> : null}
    {loading ? <p role="status" className="border-b border-[var(--line)] px-5 py-2 text-xs text-[var(--muted)]">Loading calendar…</p> : null}
    {view === "month" ? <div className="overflow-x-auto" aria-label="Call calendar" aria-busy={loading}>
      <div className="min-w-[560px]">
        <div className="grid grid-cols-7 border-b border-[var(--line)] bg-white">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label) => <span key={label} className="px-3 py-3 text-xs font-semibold text-[var(--muted)]">{label}</span>)}</div>
        <div className="grid grid-cols-7">{monthDays.map((value) => {
          const entries = dayEvents.get(value) ?? [];
          const currentMonth = value.startsWith(day.slice(0, 7));
          return <div key={value} className={`flex min-h-[126px] min-w-0 flex-col border-b border-r border-[var(--line)] p-1.5 sm:min-h-[140px] sm:p-2 ${!currentMonth ? "bg-stone-50" : value === day ? "bg-rose-50/30" : "bg-white"}`}>
            <button aria-label={`Open day ${value}`} onClick={() => openDay(value)} className="mb-1 flex w-full items-center gap-1 rounded-lg text-left hover:bg-[var(--bg)] focus-visible:outline-2 focus-visible:outline-[var(--brand)]">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${value === today ? "bg-[var(--brand)] text-white" : value === day ? "bg-rose-100 text-[var(--brand-deep)]" : currentMonth ? "text-[var(--ink)]" : "text-stone-400"}`}>{Number(value.slice(-2))}</span>
              {value.endsWith("-01") ? <span className="truncate text-[10px] text-[var(--muted)]">{dateLabel(value, { month: "short" })}</span> : null}
            </button>
            <div className="space-y-1">{entries.slice(0, 3).map((event) => eventButton(event, true))}</div>
            {entries.length > 3 ? <button onClick={() => openDay(value)} aria-label={`Show ${entries.length - 3} more events on ${value}`} className="mt-1 rounded px-1 py-1 text-left text-[11px] font-semibold text-[var(--brand-deep)] hover:bg-rose-50">+{entries.length - 3} more</button> : null}
            {!entries.length ? <button onClick={() => openDay(value)} aria-label={`Choose call time on ${value}`} className="mt-1 flex-1 rounded-lg p-1 text-left text-[11px] text-[var(--muted)] opacity-0 transition hover:bg-rose-50 hover:text-[var(--brand-deep)] hover:opacity-100 focus-visible:opacity-100">+ Add call</button> : null}
          </div>;
        })}</div>
      </div>
    </div> : <div ref={grid} className="max-h-[630px] overflow-auto" aria-label="Call calendar" aria-busy={loading}>
      <div className={view === "week" ? "min-w-[700px]" : ""}>
        <div className="sticky top-0 z-30 grid border-b border-[var(--line)] bg-white/95 backdrop-blur" style={{ gridTemplateColumns: `60px repeat(${visibleDays.length}, minmax(0, 1fr))` }}>
          <span className="px-1 py-2 text-center text-[9px] text-[var(--muted)]">UTC+5:30</span>
          {visibleDays.map((value) => <button key={value} onClick={() => openDay(value)} className={`border-l border-[var(--line)] px-2 py-2 text-left text-xs font-semibold hover:bg-[var(--bg)] ${value === today ? "text-[var(--brand-deep)]" : ""}`}>{dateLabel(value, { weekday: "short", day: "numeric", month: "short" })}</button>)}
        </div>
        {slots.map((time) => <div key={time} className="grid" style={{ gridTemplateColumns: `60px repeat(${visibleDays.length}, minmax(0, 1fr))` }}>
          <div className="sticky left-0 z-10 border-b border-[var(--line)] bg-white px-2 py-2 text-right text-[10px] tabular-nums text-[var(--muted)]">{time.endsWith(":00") ? timeLabel(time) : ""}</div>
          {visibleDays.map((value) => {
            const entries = slotEvents.get(`${value}T${time}`) ?? [];
            return <div key={value} className={`relative min-h-[42px] border-b border-l border-[var(--line)] ${time.endsWith(":30") ? "bg-stone-50/40" : ""}`}>
              <button disabled={loading} onClick={() => onAddCall(`${value}T${time}`)} aria-label={`Add call on ${value} at ${time}`} className="absolute inset-0 w-full text-left transition hover:bg-[var(--brand)]/5 focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-[var(--brand)]"><span className="sr-only">Add call</span></button>
              <div className="pointer-events-none relative space-y-1 p-1">{entries.map((event) => eventButton(event))}</div>
            </div>;
          })}
        </div>)}
      </div>
    </div>}
    <footer className="flex flex-wrap items-center gap-4 border-t border-[var(--line)] px-5 py-3 text-[11px] text-[var(--muted)]">{eventKinds.map(([kind, label]) => <span key={kind} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full border ${tones[kind]}`} />{label}</span>)}<span className="ml-auto">{view === "month" ? "Open any day to add calls" : "30-minute slots · all 24 hours"}</span></footer>
  </section>;
}
