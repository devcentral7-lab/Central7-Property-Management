import Link from "next/link";

export function RequestTabs({ active }: { active: "general" | "ikman" }) {
  return <nav aria-label="Request categories" className="tab-scroll">
    {[{ id: "general", label: "Change Requests", href: "/app/my-requests" }, { id: "ikman", label: "Ikman.lk", href: "/app/my-requests?tab=ikman" }].map((tab) =>
      <Link key={tab.id} href={tab.href} aria-current={active === tab.id ? "page" : undefined} className={`rounded-full px-4 py-2 text-sm font-semibold ${active === tab.id ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-[var(--card)] text-[var(--muted)]"}`}>{tab.label}</Link>
    )}
  </nav>;
}
