import Link from "next/link";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { todayIso } from "@/lib/finance-shared";
import { FinanceHeader, secondaryButton } from "../../finance-ui";
import { VoucherForm } from "../voucher-form";

export default async function NewPaymentVoucherPage() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") redirect("/app");
  return <div className="mx-auto max-w-5xl space-y-5">
    <FinanceHeader title="Payment Voucher" back={{ href: "/app/finance", label: "Finance" }}
      subtitle="Prepare and save a payment voucher, then download the PDF."
      actions={<Link href="/app/finance/payment-vouchers" className={secondaryButton}>Voucher history</Link>} />
    <VoucherForm name={profile.display_name} today={todayIso()} />
  </div>;
}
