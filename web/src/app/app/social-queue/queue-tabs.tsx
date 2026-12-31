import Link from "next/link";
import { queueHref, SOCIAL_QUEUE_TABS, type SocialQueueTab, type QueuePendingCounts } from "@/lib/social-queue-shared";

export function QueueTabs({ active, q = "", counts }: { active: SocialQueueTab; q?: string; counts?: Partial<QueuePendingCounts> }) {
  return <nav aria-label="Queue categories" className="mt-5 flex flex-wrap gap-2 border-b border-[var(--line)] pb-4 sm:mt-6">
    {SOCIAL_QUEUE_TABS.map(tab => {
      const selected = active === tab.id;
      const count = tab.id === "history" ? 0 : counts?.[tab.id] ?? 0;
      const badgeId = `queue-count-${tab.id}`;
      return <Link key={tab.id} href={queueHref({ tab: tab.id, q })} aria-label={tab.label} aria-describedby={count > 0 ? badgeId : undefined} aria-current={selected ? "page" : undefined} className={`rounded-full px-3.5 py-2 text-sm font-semibold transition ${selected ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--bg-accent)] hover:text-[var(--ink)]"}`}>
        {tab.label}
        {count > 0 ? <span id={badgeId} aria-label={`${count.toLocaleString()} pending jobs`} title={`${count.toLocaleString()} pending jobs`} className={`ml-1.5 inline-flex min-w-5 justify-center rounded-full px-1.5 text-[10px] leading-4 ${selected ? "bg-white text-[var(--brand)]" : "bg-[var(--brand)] text-white"}`}>{count.toLocaleString()}</span> : null}
      </Link>;
    })}
  </nav>;
}
