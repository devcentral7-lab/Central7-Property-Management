"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { VOUCHER_DOCUMENTS, VOUCHER_METHODS } from "@/lib/payment-voucher-shared";
import { formatDate } from "@/lib/finance-shared";
import { primaryButton, secondaryButton } from "../finance-ui";
import { savePaymentVoucher } from "./actions";

const input = "mt-1.5 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/10";
const card = "rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6";

export function VoucherForm({ name, today }: { name: string; today: string }) {
  const router = useRouter();
  const submission = useRef<string | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [method, setMethod] = useState("Cash");
  const [other, setOther] = useState(false);

  return (
    <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setError("");
      const data = new FormData(event.currentTarget);
      submission.current ??= crypto.randomUUID();
      try {
        const result = await savePaymentVoucher({
          ...Object.fromEntries(data),
          supporting_documents: data.getAll("supporting_documents"),
        }, submission.current);
        if (!result.ok) { setError(result.error); return; }
        router.push(`/app/finance/payment-vouchers/${result.id}`);
        router.refresh();
      } catch {
        setError("Could not save the voucher. Please try again.");
      } finally { busy.current = false; setPending(false); }
    }}>
      <fieldset disabled={pending} className="space-y-4 disabled:opacity-70">
        <section className={card}>
          <h2 className="font-display text-lg font-semibold">Payee and payment details</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">Voucher number
              <input className={`${input} bg-[var(--bg-accent)] text-[var(--muted)]`} value="Assigned when saved" readOnly />
            </label>
            <label className="text-sm font-semibold">Voucher date *
              <input className={input} type="date" name="voucher_date" required min="2000-01-01" max="2100-12-31" defaultValue={today} />
            </label>
            <label className="text-sm font-semibold">Pay to (name) *
              <input className={input} name="payee_name" required maxLength={200} autoComplete="off" />
            </label>
            <label className="text-sm font-semibold">Contact number
              <input className={input} type="tel" name="contact_number" maxLength={50} />
            </label>
            <label className="text-sm font-semibold">Invoice / bill no
              <input className={input} name="invoice_bill_no" maxLength={100} />
            </label>
            <label className="text-sm font-semibold">Payment method *
              <select className={input} name="payment_method" value={method} onChange={event => setMethod(event.target.value)}>
                {VOUCHER_METHODS.map(value => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">Cheque no / transfer ref{method !== "Cash" ? " *" : ""}
              <input className={input} name="payment_reference" maxLength={100} required={method !== "Cash"} />
            </label>
            <label className="text-sm font-semibold">Amount (LKR) *
              <input className={input} name="amount" type="number" inputMode="decimal" required min="0.01" max="999999999999.99" step="0.01" />
            </label>
          </div>
        </section>
        <section className={card}>
          <h2 className="font-display text-lg font-semibold">Particulars</h2>
          <label className="mt-4 block text-sm font-semibold">Payment description
            <textarea className={input} name="particulars" rows={4} maxLength={4000} />
          </label>
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">Supporting documents checklist</legend>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-3">
              {VOUCHER_DOCUMENTS.map(value => <label key={value} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="supporting_documents" value={value} className="h-4 w-4 accent-[var(--brand)]" onChange={value === "Other" ? event => setOther(event.target.checked) : undefined} />{value}
              </label>)}
            </div>
          </fieldset>
          {other ? <label className="mt-4 block text-sm font-semibold">Other documents *
            <input className={input} name="other_documents" maxLength={1000} required />
          </label> : null}
        </section>
        <section className={card}>
          <h2 className="font-display text-lg font-semibold">Prepared by</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">Your admin name, the shared company signature and the preparation date are saved automatically.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <label className="text-sm font-semibold">Name<input className={`${input} bg-[var(--bg-accent)]`} value={name} readOnly /></label>
            <div className="text-sm font-semibold">Signature
              {/* The user selected the existing shared invoice signature. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/signature.png" alt="Shared company signature" className="mt-2 h-14 max-w-full object-contain object-left" />
            </div>
            <div className="text-sm font-semibold">Date<p className="mt-3 font-normal">{formatDate(today)}</p><p className="mt-1 text-xs font-normal text-[var(--muted)]">Sri Lanka date at the time of saving</p></div>
          </div>
        </section>
        {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={() => router.back()}>Cancel</button>
          <button type="submit" className={primaryButton}>{pending ? "Preparing voucher…" : "Prepare Payment Voucher"}</button>
        </div>
      </fieldset>
    </form>
  );
}
