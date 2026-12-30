import Link from "next/link";
import { MY_REQUEST_TABS, type MyRequestsTab } from "@/lib/my-requests-shared";

export function RequestTabs({ active }: { active: MyRequestsTab }) {
  return <nav aria-label="Request categories" className="flex flex-wrap gap-2">
    {MY_REQUEST_TABS.map((tab) =>
      <Link key={tab.id} href={tab.id === "all" ? "/app/my-requests" : `/app/my-requests?tab=${tab.id}`} aria-current={active === tab.id ? "page" : undefined} className={`rounded-full px-4 py-2 text-sm font-semibold ${active === tab.id ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-[var(--card)] text-[var(--muted)]"}`}>{tab.label}</Link>
    )}
  </nav>;
}
