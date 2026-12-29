import Link from "next/link";

export function HistorySourceTabs({ spreadsheet }: { spreadsheet: boolean }) {
  return <nav aria-label="History sources" className="mb-5 flex flex-wrap gap-2">
    {[{ label: "System History", active: !spreadsheet, href: "/app/ikman-republish?tab=history" }, { label: "Spreadsheet History", active: spreadsheet, href: "/app/ikman-republish?tab=history&source=spreadsheet" }].map((tab) => <Link key={tab.label} href={tab.href} aria-current={tab.active ? "page" : undefined} className={`rounded-full border px-4 py-2 text-sm font-semibold ${tab.active ? "border-[var(--sidebar)] bg-[var(--sidebar)] text-white" : "border-[var(--line)] bg-[var(--card)] text-[var(--muted)]"}`}>{tab.label}</Link>)}
  </nav>;
}
