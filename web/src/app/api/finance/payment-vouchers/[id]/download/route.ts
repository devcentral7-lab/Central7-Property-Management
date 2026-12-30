import { NextResponse } from "next/server";
import { getOptionalProfile } from "@/lib/auth";
import { loadPaymentVoucher } from "@/lib/payment-vouchers";
import { renderPaymentVoucherPdf } from "@/lib/invoice/payment-voucher-pdf";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getOptionalProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (profile.role !== "Admin") return NextResponse.json({ error: "Only Admin can download payment vouchers" }, { status: 403 });
  try {
    const { id } = await params;
    const voucher = await loadPaymentVoucher(id);
    if (!voucher) return NextResponse.json({ error: "Payment voucher not found" }, { status: 404 });
    const file = await renderPaymentVoucherPdf(voucher);
    await logAudit({ category: "finance", action: "payment_voucher_export", actorName: profile.display_name, actorKind: "staff", subjectType: "payment_voucher", subjectId: voucher.id, subjectLabel: voucher.voucher_no, summary: `Downloaded payment voucher ${voucher.voucher_no} as PDF`, details: { format: "pdf" } });
    const filename = `${voucher.voucher_no.replace(/[^a-zA-Z0-9-]/g, "_")}.pdf`;
    return new NextResponse(new Uint8Array(file), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not download the payment voucher" }, { status: 500 });
  }
}
