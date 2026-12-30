"use client";

import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import {
  approveSocialQueueItem,
  declineApprovedSocialQueueItem,
  declineSocialQueueItem,
  publishSocialQueueItem,
  revertSocialQueueItem,
  setSocialQueuePlatform,
} from "@/app/app/social-queue/actions";
import { PopupDialog } from "@/components/popup-dialog";

export type PlatformDates = Record<string, { at?: string; by?: string | null }>;

function formatWhen(iso?: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Colombo",
  });
}

function CheckMark({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
}

/** Round tick used by the platform checklist chips. */
function TickCircle({ checked, size = "h-5 w-5" }: { checked: boolean; size?: string }) {
  return (
    <span
      aria-hidden
      className={`flex ${size} shrink-0 items-center justify-center rounded-full transition ${
        checked
          ? "bg-white text-[var(--brand)] shadow-sm"
          : "border-2 border-[var(--line)] bg-white group-hover/chip:border-[var(--sidebar)]/50"
      }`}
    >
      {checked ? <CheckMark /> : null}
    </span>
  );
}

export function QueueItemCard({
  id,
  refNo,
  done,
  canDecline = false,
  readOnly = false,
  platforms,
  dates,
  meta,
  children,
}: {
  id: string;
  refNo: string;
  done: boolean;
  canDecline?: boolean;
  /** Archived completion records stay read-only when the live queue row is reused. */
  readOnly?: boolean;
  platforms: string[];
  dates: PlatformDates;
  /** Small print shown opposite the platforms, e.g. who approved it and when. */
  meta?: ReactNode;
  children: ReactNode;
}) {
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [optimisticDates, applyTick] = useOptimistic(
    dates,
    (state: PlatformDates, tick: { platform: string; done: boolean }) => {
      const next = { ...state };
      if (tick.done) next[tick.platform] = { at: new Date().toISOString() };
      else delete next[tick.platform];
      return next;
    },
  );

  const missing = platforms.filter((p) => !optimisticDates[p]);
  const tickedCount = platforms.length - missing.length;
  const canFinish = !done && missing.length === 0;

  function toggle(platform: string) {
    if (done) return;
    const nextDone = !optimisticDates[platform];
    setError(null);
    startTransition(async () => {
      applyTick({ platform, done: nextDone });
      try {
        const result = await setSocialQueuePlatform(id, platform, nextDone);
        if (!result.ok) setError(result.error);
      } catch {
        setError("Could not update platform");
      }
    });
  }

  function finish(kind: "done" | "reopen") {
    const fd = new FormData();
    fd.set("id", id);
    setError(null);
    startTransition(async () => {
      try {
        const result =
          kind === "done" ? await publishSocialQueueItem(fd) : await revertSocialQueueItem(fd);
        if (!result.ok) setError(result.error);
      } catch {
        setError("Could not update item");
      }
    });
  }

  return (
    <div className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">{children}</div>
        {done ? (
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-1 text-xs font-semibold text-[var(--muted)] sm:inline-flex">
              <CheckMark className="h-3.5 w-3.5 text-[var(--brand)]" />
              Completed
            </span>
            {!readOnly ? <button
              type="button"
              disabled={busy}
              onClick={() => finish("reopen")}
              className="rounded-full border border-[var(--line)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--ink)]/30 disabled:opacity-60"
            >
              {busy ? "Saving…" : "Reopen"}
            </button> : null}
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {canDecline ? <DeclineQueueItemButton id={id} refNo={refNo} disabled={busy || Object.keys(optimisticDates).length > 0} /> : null}
            <button
              type="button"
              disabled={busy || !canFinish}
              onClick={() => finish("done")}
              title={canFinish ? "Mark as done" : `Tick ${missing.join(", ")} first`}
              className="shrink-0 rounded-full bg-[var(--brand)] px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-[var(--brand-deep)] disabled:cursor-not-allowed disabled:bg-[var(--bg-accent)] disabled:text-[var(--muted)]"
            >
              {busy && canFinish ? "Saving…" : "Mark done"}
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--line)] pt-3">
        {platforms.length ? (
          <div role="group" aria-label="Platforms" className="flex flex-wrap items-center gap-1.5">
            {platforms.map((p) => {
              const tick = optimisticDates[p];
              const checked = Boolean(tick);
              const detail = checked
                ? `Posted${tick?.by ? ` by ${tick.by}` : ""}${tick?.at ? ` · ${formatWhen(tick.at)}` : ""}`
                : done
                  ? "Not posted"
                  : `Tick when posted on ${p}`;
              return (
                <button
                  key={p}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={done}
                  onClick={() => toggle(p)}
                  title={detail}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition disabled:cursor-default ${
                    checked
                      ? done
                        ? "border-transparent bg-[var(--bg)] text-[var(--ink)]"
                        : "border-[var(--sidebar)] bg-[var(--sidebar)] text-white"
                      : "border-[var(--line)] bg-white text-[var(--muted)] hover:border-[var(--sidebar)]/40 hover:text-[var(--ink)]"
                  }`}
                >
                  {checked ? (
                    <CheckMark className="h-3 w-3 text-[var(--brand)]" />
                  ) : (
                    <span aria-hidden className="h-2.5 w-2.5 rounded-full border-[1.5px] border-current opacity-70" />
                  )}
                  {p}
                </button>
              );
            })}
            {!done ? (
              <span className="ml-1 text-xs tabular-nums text-[var(--muted)]">
                {tickedCount}/{platforms.length} posted
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-[var(--muted)]">No platforms requested.</p>
        )}
        {meta ? <div className="text-xs text-[var(--muted)]">{meta}</div> : null}
      </div>
      {error ? (
        <p className="mt-2 text-xs font-medium text-[var(--danger)]">{error}</p>
      ) : null}
    </div>
  );
}

function DeclineQueueItemButton({ id, refNo, disabled }: { id: string; refNo: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function decline() {
    const data = new FormData();
    data.set("id", id);
    data.set("reason", reason);
    setError(null);
    startTransition(async () => {
      try {
        const result = await declineApprovedSocialQueueItem(data);
        if (!result.ok) setError(result.error);
        else setOpen(false);
      } catch {
        setError("Could not decline this request. Please try again.");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || pending}
        title={disabled ? "Only requests without posted platforms can be declined" : undefined}
        onClick={() => { setReason(""); setError(null); setOpen(true); }}
        className="rounded-full border border-[var(--line)] px-3.5 py-1.5 text-sm font-semibold text-[var(--danger)] transition hover:bg-[var(--bg-accent)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        Decline
      </button>
      <PopupDialog open={open} onClose={() => setOpen(false)} title="Decline Social Media Request" subtitle={refNo} busy={pending}>
        <p className="text-sm text-[var(--muted)]">Remove this request from the social media queue? The property will remain unchanged.</p>
        <label className="mt-4 block text-sm font-medium">
          Reason (optional)
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            disabled={pending}
            className="mt-2 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-sm"
          />
        </label>
        {error ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" disabled={pending} onClick={() => setOpen(false)} className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold disabled:opacity-50">Cancel</button>
          <button type="button" disabled={pending} onClick={decline} className="rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-50">{pending ? "Declining…" : "Confirm Decline"}</button>
        </div>
      </PopupDialog>
    </>
  );
}

export type SocialQueueStatus = "pending" | "approved" | "published";

export function queueStatusLabel(status: SocialQueueStatus) {
  if (status === "pending") return "Pending approval";
  if (status === "approved") return "Pending publish";
  return "Done";
}

export function SocialQueueStatusBadge({
  status,
  compact = false,
}: {
  status: SocialQueueStatus;
  compact?: boolean;
}) {
  const styles =
    status === "pending"
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : status === "approved"
        ? "bg-sky-50 text-sky-800 border-sky-200"
        : "bg-emerald-50 text-emerald-800 border-emerald-200";
  const label =
    compact && status === "pending"
      ? "Pending"
      : compact && status === "approved"
        ? "Approved"
        : queueStatusLabel(status);
  return (
    <span
      className={`inline-flex rounded-full border font-semibold ${styles} ${
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      }`}
    >
      {label}
    </span>
  );
}

/** Admin Approvals table: Publish On + Action cells with shared platform selection. */
export function SocialApprovalTableCells({
  id,
  status,
  platforms = [],
}: {
  id: string;
  status: SocialQueueStatus;
  platforms?: string[];
}) {
  return (
    <SocialQueueActions
      id={id}
      status={status}
      mode="activity"
      platforms={platforms}
      splitCells
    />
  );
}

/** Activity = pick platforms + approve. SMQ = publish / revert publish. */
export function SocialQueueActions({
  id,
  status,
  mode,
  platforms = [],
  /** Render as two <td>s (Publish On / Action) for the Admin Approvals table. */
  splitCells = false,
}: {
  id: string;
  status: SocialQueueStatus;
  mode: "activity" | "smq";
  /** Requested platforms; on approve, only the ones left selected are kept. */
  platforms?: string[];
  splitCells?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string[]>(platforms);
  const [error, setError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  function run(action: "approve" | "decline" | "publish" | "revert") {
    const fd = new FormData();
    fd.set("id", id);
    if (action === "approve") {
      for (const p of selected) fd.append("platforms", p);
    }
    if (action === "decline") fd.set("reason", reason);
    setError(null);
    startTransition(async () => {
      try {
        const result =
          action === "approve"
            ? await approveSocialQueueItem(fd)
            : action === "decline"
              ? await declineSocialQueueItem(fd)
              : action === "publish"
                ? await publishSocialQueueItem(fd)
                : await revertSocialQueueItem(fd);
        if (!result.ok) setError(result.error);
      } catch {
        setError("Could not update item");
      }
    });
  }

  function toggle(platform: string) {
    setSelected((cur) =>
      cur.includes(platform) ? cur.filter((p) => p !== platform) : [...cur, platform],
    );
  }

  if (mode === "activity") {
    if (status !== "pending") {
      return splitCells ? (
        <>
          <td className="px-5 py-4" data-row-ignore>
            <span className="text-xs text-[var(--muted)]">—</span>
          </td>
          <td className="px-5 py-4" data-row-ignore>
            <span className="text-xs text-[var(--muted)]">—</span>
          </td>
        </>
      ) : null;
    }
    const noneSelected = platforms.length > 0 && selected.length === 0;
    const platformsBlock = platforms.length ? (
      <div role="group" aria-label="Publish on" className="flex flex-wrap gap-1">
        {platforms.map((p) => {
          const checked = selected.includes(p);
          return (
            <button
              key={p}
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={pending}
              onClick={() => toggle(p)}
              title={checked ? `Approve for ${p}` : `Not approved for ${p}`}
              className={`group/chip inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
                checked
                  ? "border-[var(--sidebar)] bg-[var(--sidebar)] text-white"
                  : "border-[var(--line)] bg-white text-[var(--ink)] hover:border-[var(--sidebar)]/40"
              }`}
            >
              <TickCircle checked={checked} size="h-3.5 w-3.5" />
              {p}
            </button>
          );
        })}
      </div>
    ) : (
      <span className="text-xs text-[var(--muted)]">—</span>
    );

    const decideBlock = (
      <div className="space-y-2">
        {declining ? (
          <div className="space-y-2">
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
              autoFocus
              disabled={pending}
              placeholder="Reason (optional)"
              className="w-full rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs"
            />
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={pending}
                onClick={() => run("decline")}
                className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                {pending ? "Declining…" : "Confirm decline"}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setDeclining(false);
                  setReason("");
                  setError(null);
                }}
                className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-accent)] disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={pending || noneSelected}
              onClick={() => run("approve")}
              title={noneSelected ? "Select at least one platform" : undefined}
              className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--brand-deep)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending
                ? "Saving…"
                : platforms.length && selected.length < platforms.length
                  ? `Approve ${selected.length}/${platforms.length}`
                  : "Approve"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setDeclining(true)}
              className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--bg-accent)] disabled:opacity-60"
            >
              Decline
            </button>
          </div>
        )}
        {error ? (
          <p className="text-xs font-medium text-[var(--danger)]">{error}</p>
        ) : null}
      </div>
    );

    if (splitCells) {
      return (
        <>
          <td className="px-5 py-4" data-row-ignore>
            {platformsBlock}
          </td>
          <td className="min-w-40 px-5 py-4" data-row-ignore>
            {decideBlock}
          </td>
        </>
      );
    }

    return (
      <div className="space-y-2.5">
        {platformsBlock}
        {decideBlock}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {status === "approved" ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => run("publish")}
          className="rounded-full bg-[var(--brand)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-60"
        >
          {pending ? "Saving…" : "Mark published"}
        </button>
      ) : null}
      {status === "published" ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => run("revert")}
          className="rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-accent)] disabled:opacity-60"
        >
          {pending ? "Saving…" : "Revert to pending"}
        </button>
      ) : null}
      {error ? (
        <p className="w-full text-xs font-medium text-[var(--danger)]">{error}</p>
      ) : null}
    </div>
  );
}
