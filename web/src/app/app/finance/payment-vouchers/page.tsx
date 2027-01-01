import Link from "next/link";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadPaymentVouchers } from "@/lib/payment-vouchers";
import { formatDate } from "@/lib/finance-shared";
import { formatVoucherAmount } from "@/lib/payment-voucher-shared";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Pager, pageFromParam } from "@/components/pager";
import { FinanceHeader, primaryButton } from "../finance-ui";

export default async function PaymentVouchersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") redirect("/app");
  const params = await searchParams;
  const q = (typeof params.q === "string" ? params.q : "").trim().slice(0, 100);
  const data = await loadPaymentVouchers(q, pageFromParam(params.page));
  return <div className="space-y-5">
    <FinanceHeader title="Payment Vouchers" back={{ href: "/app/finance", label: "Finance" }}
      subtitle="Saved vouchers and their preparation details."
      actions={<Link href="/app/finance/payment-vouchers/new" className={primaryButton}>New Payment Voucher</Link>} />
    <LiveFilterForm action="/app/finance/payment-vouchers" className="rounded-2xl border border-[var(--line)] bg-white p-4">
      <label className="block text-sm font-semibold">Search vouchers
        <input name="q" type="search" defaultValue={q} maxLength={100} placeholder="Voucher number, payee, invoice or payment reference" className="mt-2 w-full rounded-xl border border-[var(--line)] px-3 py-2.5 text-sm font-normal" />
      </label>
    </LiveFilterForm>
    <p className="text-sm text-[var(--muted)]">{data.total} voucher{data.total === 1 ? "" : "s"} · 25 per page</p>
    <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-[var(--bg-accent)]"><tr>{["Voucher", "Date", "Payee", "Method", "Amount", "Prepared by", "Actions"].map(label => <th key={label} className="whitespace-nowrap px-4 py-3">{label}</th>)}</tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.id} className="border-t border-[var(--line)]">
          <td className="px-4 py-4"><Link href={`/app/finance/payment-vouchers/${row.id}`} className="whitespace-nowrap font-semibold text-[var(--brand)] hover:underline">{row.voucher_no}</Link></td>
          <td className="whitespace-nowrap px-4 py-4">{formatDate(row.voucher_date)}</td><td className="px-4 py-4">{row.payee_name}</td><td className="whitespace-nowrap px-4 py-4">{row.payment_method}</td>
          <td className="whitespace-nowrap px-4 py-4 tabular-nums">{formatVoucherAmount(row.amount)}</td><td className="px-4 py-4">{row.prepared_by_name}</td>
          <td className="px-4 py-4"><Link href={`/app/finance/payment-vouchers/${row.id}/edit`} className="font-semibold text-[var(--brand)] hover:underline" aria-label={`Edit ${row.voucher_no}`}>Edit</Link></td>
        </tr>)}</tbody>
      </table>
      {data.rows.length ? null : <p className="p-6 text-center text-sm text-[var(--muted)]">{q ? "No matching vouchers." : "No payment vouchers prepared yet."}</p>}
    </div>
    <Pager page={data.page} totalPages={Math.max(1, Math.ceil(data.total / 25))} hrefFor={page => `/app/finance/payment-vouchers?${new URLSearchParams({ ...(q ? { q } : {}), page: String(page) })}`} />
  </div>;
}
