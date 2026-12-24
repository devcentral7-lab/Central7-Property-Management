"use client";

import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

const SIZES = {
  md: "sm:max-w-md",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
} as const;
const dialogStack: HTMLElement[] = [];

/** Centred dialog (bottom sheet on mobile) that can stack above the property modal. */
export function PopupDialog({
  open,
  onClose,
  title,
  subtitle,
  busy,
  size = "md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  busy?: boolean;
  size?: keyof typeof SIZES;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(() => { if (!busy) onClose(); });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const wrapper = dialog.parentElement;
    const background = Array.from(document.body.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el !== wrapper);
    const inertStates = background.map((el) => [el, el.inert] as const);
    for (const [el] of inertStates) el.inert = true;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogStack.push(dialog);
    const isTop = () => dialogStack.at(-1) === dialog;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')).filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]') && el.getClientRects().length > 0);
    const focusInside = () => (focusable()[0] ?? dialog).focus({ preventScroll: true });
    focusInside();
    function onFocus(e: FocusEvent) {
      if (isTop() && !dialog!.contains(e.target as Node)) focusInside();
    }
    function onKey(e: KeyboardEvent) {
      if (!isTop()) return;
      if (e.key === "Tab") {
        const items = focusable();
        const first = items[0]; const last = items.at(-1);
        if (!first || e.shiftKey && (document.activeElement === first || document.activeElement === dialog) || !e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          (e.shiftKey ? last ?? dialog! : first ?? dialog!).focus();
        }
        return;
      }
      if (e.key !== "Escape") return;
      // Capture phase + stop so the parent property modal stays open.
      e.stopImmediatePropagation();
      e.stopPropagation();
      e.preventDefault();
      dismiss();
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus, true);
      dialogStack.splice(dialogStack.indexOf(dialog), 1);
      for (const [el, inert] of inertStates) el.inert = inert;
      document.body.style.overflow = overflow;
      if (previousFocus?.isConnected && !previousFocus.closest('[inert]')) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close"
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={() => !busy && onClose()}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative z-10 flex max-h-[90dvh] w-full flex-col rounded-t-2xl border border-[var(--line)] bg-[var(--card)] shadow-2xl sm:rounded-2xl ${SIZES[size]}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-semibold">
              {title}
            </h2>
            {subtitle ? <p className="text-xs text-[var(--muted)]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--bg-accent)] disabled:opacity-50"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M5 5l10 10M15 5 5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
