import Link from "next/link";

export function QueueTabs({ active }: { active: "social" | "ikman" }) {
  return <nav aria-label="Queue categories" className="tab-scroll mt-5 sm:mt-6">
    {[{ id: "social", label: "Social Media", href: "/app/social-queue" }, { id: "ikman", label: "Ikman.lk", href: "/app/social-queue?channel=ikman" }].map((tab) => <Link key={tab.id} href={tab.href} aria-current={active === tab.id ? "page" : undefined} className={`rounded-full px-4 py-2 text-sm font-semibold ${active === tab.id ? "bg-[var(--brand)] text-white" : "border border-[var(--line)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--bg-accent)]"}`}>{tab.label}</Link>)}
  </nav>;
}
