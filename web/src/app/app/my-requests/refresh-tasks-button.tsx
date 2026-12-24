"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshTasksButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return <button type="button" disabled={pending} onClick={() => startTransition(() => router.refresh())} className="rounded-full border border-[var(--line)] bg-[var(--card)] px-4 py-2 text-sm font-semibold hover:bg-[var(--bg-accent)] disabled:opacity-50">{pending ? "Refreshing…" : "Refresh"}</button>;
}
