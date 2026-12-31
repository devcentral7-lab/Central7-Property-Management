import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadPaymentVoucher } from "@/lib/payment-vouchers";
import { FinanceHeader, primaryButton, secondaryButton } from "../../finance-ui";
import { VoucherPreview } from "../voucher-preview";
import {SavedVoucherDocuments} from "../document-uploader";
import {listVoucherDocuments} from "@/lib/voucher-documents";

export default async function PaymentVoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireProfile();
  if (profile.role !== "Admin") redirect("/app");
  const { id } = await params;
  const voucher = await loadPaymentVoucher(id);
  if (!voucher) notFound();
  const documents=await listVoucherDocuments(id);
  return <div className="mx-auto max-w-5xl space-y-5">
    <FinanceHeader title={voucher.voucher_no} back={{ href: "/app/finance/payment-vouchers", label: "Voucher history" }} subtitle="Payment voucher"
      actions={<><Link href="/app/finance/payment-vouchers/new" className={secondaryButton}>New Payment Voucher</Link><a href={`/api/finance/payment-vouchers/${voucher.id}/download`} className={primaryButton}>Download PDF</a></>} />
    <VoucherPreview voucher={voucher} />
    <SavedVoucherDocuments voucherId={voucher.id} documents={documents}/>
  </div>;
}
