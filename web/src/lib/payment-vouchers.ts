import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { UUID_RE } from "@/lib/finance-shared";
import type { PaymentVoucher, VoucherListRow } from "@/lib/payment-voucher-shared";
export async function requireVoucherAdmin() {
  const profile = await requireProfile();
  if (profile.role !== "Admin") throw new Error("Only Admin can prepare payment vouchers");
  return profile;
}
export async function loadPaymentVouchers(query = "", page = 1) {
  await requireVoucherAdmin();
  const client = await createClient();
  const {data,error} = await client.rpc("finance_payment_vouchers", {p_query:query.trim().slice(0,100),p_page:Math.max(1,Math.min(10000,Math.floor(page)||1))});
  if (error) throw new Error("Could not load payment vouchers");
  return data as {rows:VoucherListRow[];total:number;page:number};
}
export async function loadPaymentVoucher(id: string) {
  await requireVoucherAdmin();
  if (!UUID_RE.test(id)) return null;
  const client = await createClient();
  const {data,error} = await client.rpc("finance_get_payment_voucher",{p_id:id});
  if (error) throw new Error("Could not load payment voucher");
  return data as PaymentVoucher | null;
}
