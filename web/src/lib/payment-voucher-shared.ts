export const VOUCHER_METHODS = ["Cash", "Cheque", "Bank transfer"] as const;
export const VOUCHER_DOCUMENTS = ["Invoice / bill", "Receipt", "Agreement", "Approval email", "Other"] as const;
export type VoucherInput = { voucher_date: string; payee_name: string; contact_number: string; invoice_bill_no: string; payment_method: string; payment_reference: string; amount: string; particulars: string; supporting_documents: string[]; other_documents: string };
export type PaymentVoucher = Omit<VoucherInput, "amount"> & { id: string; voucher_no: string; amount: number; prepared_by: string | null; prepared_by_name: string; prepared_at: string; prepared_on: string; signature_data: string; revision?: number; updated_at?: string | null; updated_by_name?: string | null };
export type VoucherListRow = Pick<PaymentVoucher,"id"|"voucher_no"|"voucher_date"|"payee_name"|"payment_method"|"amount"|"prepared_by_name"|"prepared_at">;
export function formatVoucherAmount(amount: number) {
  return `LKR ${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function parseVoucherInput(value: unknown): VoucherInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid voucher details");
  const source = value as Record<string, unknown>;
  function text(key: string, max: number) {
    const raw = source[key] ?? "";
    if (typeof raw !== "string" || raw.trim().length > max) throw new Error(`Invalid ${key.replaceAll("_", " ")}`);
    return raw.trim();
  }
  const result: VoucherInput = { voucher_date: text("voucher_date",10),payee_name:text("payee_name",200),contact_number:text("contact_number",50),invoice_bill_no:text("invoice_bill_no",100),payment_method:text("payment_method",30),payment_reference:text("payment_reference",100),amount:text("amount",20).replaceAll(",",""),particulars:text("particulars",4000),supporting_documents:[],other_documents:text("other_documents",1000) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result.voucher_date) || !Number.isFinite(Date.parse(result.voucher_date)) || new Date(result.voucher_date).toISOString().slice(0,10) !== result.voucher_date || Number(result.voucher_date.slice(0,4)) < 2000 || Number(result.voucher_date.slice(0,4)) > 2100) throw new Error("Enter a valid voucher date");
  if (!result.payee_name) throw new Error("Payee name is required");
  if (!(VOUCHER_METHODS as readonly string[]).includes(result.payment_method)) throw new Error("Choose a payment method");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(result.amount) || Number(result.amount) <= 0) throw new Error("Enter a positive amount with up to two decimal places");
  if (result.payment_method !== "Cash" && !result.payment_reference) throw new Error("Cheque number or transfer reference is required");
  const docs = source.supporting_documents ?? [];
  if (!Array.isArray(docs) || docs.length > 20 || docs.some(item => typeof item !== "string" || !(VOUCHER_DOCUMENTS as readonly string[]).includes(item))) throw new Error("Choose valid supporting documents");
  result.supporting_documents = [...new Set(docs)].sort();
  if (result.supporting_documents.includes("Other") !== Boolean(result.other_documents)) throw new Error("Select Other and describe the additional documents");
  return result;
}
