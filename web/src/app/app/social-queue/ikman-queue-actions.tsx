"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markIkmanQueueRepublished } from "./ikman-actions";

export function IkmanQueueCompleteButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return <div className="space-y-2" data-row-ignore>
    <button type="button" disabled={pending} className="rounded-full bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-deep)] disabled:opacity-60" onClick={() => {
      setError(null);
      startTransition(async () => {
        const result = await markIkmanQueueRepublished(id);
        if (!result.ok) setError(result.error);
        else router.refresh();
      });
    }}>{pending ? "Saving…" : "Mark republished"}</button>
    {error ? <p role="alert" className="max-w-sm text-sm text-[var(--danger)]">{error}</p> : null}
  </div>;
}
