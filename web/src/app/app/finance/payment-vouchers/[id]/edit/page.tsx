import { notFound, redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadPaymentVoucher } from "@/lib/payment-vouchers";
import { todayIso } from "@/lib/finance-shared";
import { listVoucherDocuments } from "@/lib/voucher-documents";
import { FinanceHeader } from "../../../finance-ui";
import { VoucherForm } from "../../voucher-form";
import { SavedVoucherDocuments } from "../../document-uploader";

export default async function EditPaymentVoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") redirect("/app");
  const { id } = await params;
  const voucher = await loadPaymentVoucher(id);
  if (!voucher) notFound();
  const documents = await listVoucherDocuments(id);
  return <div className="mx-auto max-w-5xl space-y-5">
    <FinanceHeader title={`Edit ${voucher.voucher_no}`} back={{ href: `/app/finance/payment-vouchers/${id}`, label: "Voucher" }} subtitle="Update payment details and the supporting documents checklist." />
    <VoucherForm key={`${voucher.id}:${voucher.revision ?? 0}`} name={profile.display_name} today={todayIso()} voucher={voucher} />
    <SavedVoucherDocuments voucherId={id} documents={documents} />
  </div>;
}
