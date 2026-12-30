import Link from "next/link";
import { queueHref, SOCIAL_QUEUE_TABS, type SocialQueueTab } from "@/lib/social-queue-shared";

export function QueueTabs({ active, q = "" }: { active: SocialQueueTab; q?: string }) {
  return <nav aria-label="Queue categories" className="mt-5 flex flex-wrap gap-2 border-b border-[var(--line)] pb-4 sm:mt-6">
    {SOCIAL_QUEUE_TABS.map(tab => <Link key={tab.id} href={queueHref({ tab: tab.id, q })} aria-current={active === tab.id ? "page" : undefined} className={`rounded-full px-3.5 py-2 text-sm font-semibold transition ${active === tab.id ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--bg-accent)] hover:text-[var(--ink)]"}`}>{tab.label}</Link>)}
  </nav>;
}
