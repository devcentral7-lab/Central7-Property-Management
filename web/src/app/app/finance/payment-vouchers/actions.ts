"use server";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {revalidatePath} from "next/cache";
import {requireVoucherAdmin} from "@/lib/payment-vouchers";
import {parseVoucherInput} from "@/lib/payment-voucher-shared";
import {UUID_RE} from "@/lib/finance-shared";
import {createClient} from "@/lib/supabase/server";
import {createAdminClient} from "@/lib/supabase/admin";
import {documentService} from "@/lib/voucher-documents";
import {getDriveClient} from "@/lib/drive/photos";

export async function updatePaymentVoucher(id: string, input: unknown, revision: number): Promise<{ok:true;id:string}|{ok:false;error:string}> {
  try {
    await requireVoucherAdmin();
    if (!UUID_RE.test(id) || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid voucher update");
    const payload = parseVoucherInput(input);
    const client = await createClient();
    const {data,error} = await client.rpc("finance_update_payment_voucher", {p_id:id,p_data:payload,p_expected_revision:revision});
    if (error) throw new Error(error.message);
    if (!data || !UUID_RE.test(String(data))) throw new Error("Could not update the payment voucher");
    revalidatePath("/app/finance/payment-vouchers");
    revalidatePath(`/app/finance/payment-vouchers/${id}`);
    revalidatePath(`/app/finance/payment-vouchers/${id}/edit`);
    return {ok:true,id:String(data)};
  } catch (error) {
    return {ok:false,error:error instanceof Error ? error.message : "Could not update the payment voucher"};
  }
}

export async function savePaymentVoucher(input: unknown, requestKey: string): Promise<{ok:true;id:string}|{ok:false;error:string}> {
  try {
    const profile = await requireVoucherAdmin();
    if (!UUID_RE.test(requestKey)) throw new Error("Invalid voucher submission");
    const payload = parseVoucherInput(input);
    const bytes = await readFile(path.join(process.cwd(),"public","signature.png"));
    if (bytes.length > 150000 || bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a") throw new Error("The company signature is unavailable");
    const admin = createAdminClient();
    const asset = await admin.rpc("finance_register_voucher_signature",{p_png_data:`data:image/png;base64,${bytes.toString("base64")}`});
    if (asset.error || !asset.data) throw new Error("Could not load the company signature");
    const client = await createClient();
    const {data,error} = await client.rpc("finance_create_payment_voucher_with_documents",{p_data:payload,p_request_key:requestKey,p_signature_id:asset.data});
    if (error) throw new Error(error.message);
    if (!data || !UUID_RE.test(String(data))) throw new Error("Could not prepare the payment voucher");
    // The database transaction is authoritative. A temporary Drive outage must
    // never turn a successfully prepared voucher into an apparent failure.
    try {
      const storage = await documentService<{folder_id:string|null;voucher_no:string}|null>("prepared",profile.id,{request_key:requestKey});
      if(storage?.folder_id){const drive=await getDriveClient();await drive.files.update({fileId:storage.folder_id,requestBody:{name:storage.voucher_no},supportsAllDrives:true});}
    } catch { console.warn("Voucher saved; its supporting-document folder will retain its draft name until storage is available."); }
    revalidatePath("/app/finance/payment-vouchers");
    return {ok:true,id:String(data)};
  } catch (error) {
    return {ok:false,error:error instanceof Error ? error.message : "Could not prepare the payment voucher"};
  }
}
