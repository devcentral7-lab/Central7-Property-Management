"use client";
import {useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {DOCUMENT_CHUNK_BYTES,parseDocument,type VoucherDocument} from "@/lib/voucher-documents-shared";
import {VOUCHER_DOCUMENTS} from "@/lib/payment-voucher-shared";
import {secondaryButton} from "../finance-ui";

type Upload={id:string;file:File;category:string;status:"waiting"|"uploading"|"uploaded"|"error";offset:number;error?:string;preview:string};
export type UploadSummary={busy:boolean;unfinished:boolean;categories:string[]};
async function call(url:string,init?:RequestInit) {
  const response=await fetch(url,init);const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Document transfer failed. Please retry");return data;
}
const base="/api/finance/voucher-documents";
export function DocumentUploader({requestKey,voucherId,onChange,onUploaded}:{requestKey:()=>string;voucherId?:string;onChange?:(summary:UploadSummary)=>void;onUploaded?:()=>void}) {
  const [items,setItems]=useState<Upload[]>([]),[category,setCategory]=useState("Invoice / bill"),[error,setError]=useState("");
  const current=useRef(items),running=useRef(false),urls=useRef(new Set<string>());
  useEffect(()=>()=>{for(const url of urls.current)URL.revokeObjectURL(url);},[]);
  function publish(next:Upload[]) {current.current=next;setItems(next);onChange?.({busy:next.some(i=>i.status==="uploading"),unfinished:next.some(i=>i.status!=="uploaded"),categories:[...new Set(next.filter(i=>i.status==="uploaded").map(i=>i.category))]});}
  function update(id:string,patch:Partial<Upload>) {publish(current.current.map(item=>item.id===id?{...item,...patch}:item));}
  async function transfer(item:Upload) {
    update(item.id,{status:"uploading",error:undefined});
    try {
      await call(base,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:item.id,request_key:requestKey(),voucher_id:voucherId,name:item.file.name,mime_type:item.file.type,byte_size:item.file.size,category:item.category})});
      let state=await call(`${base}/${item.id}?status=1`),offset=state.offset as number;
      update(item.id,{offset});
      while(state.status!=="uploaded"&&offset<item.file.size){
        let retries=0;
        while(true){
          try{
            state=await call(`${base}/${item.id}`,{method:"PUT",headers:{"Content-Type":"application/octet-stream","x-upload-offset":String(offset)},body:item.file.slice(offset,offset+DOCUMENT_CHUNK_BYTES)});
            offset=state.offset;update(item.id,{offset});break;
          }catch(e){
            if(++retries>2)throw e;
            await new Promise(resolve=>setTimeout(resolve,retries*1000));
            state=await call(`${base}/${item.id}?status=1`);offset=state.offset;update(item.id,{offset});
            if(state.status==="uploaded")break;
          }
        }
      }
      if(state.status!=="uploaded")throw new Error("Upload did not finish. Please retry");
      update(item.id,{status:"uploaded",offset:item.file.size});onUploaded?.();
    }catch(e){update(item.id,{status:"error",error:e instanceof Error?e.message:"Upload failed. Please retry"});}
  }
  async function queue() {
    if(running.current)return;running.current=true;
    try{while(true){const item=current.current.find(i=>i.status==="waiting");if(!item)break;await transfer(item);}}
    finally{running.current=false;}
  }
  function add(files:FileList|File[]) {
    const accepted:Upload[]=[];setError("");
    try{
      if(current.current.length+files.length>10)throw new Error("Choose up to 10 supporting documents");
      for(const file of Array.from(files)){
        parseDocument({name:file.name,mime_type:file.type,byte_size:file.size,category});
        const preview=URL.createObjectURL(file);urls.current.add(preview);
        accepted.push({id:crypto.randomUUID(),file,category,status:"waiting",offset:0,preview});
      }
      publish([...current.current,...accepted]);void queue();
    }catch(e){for(const item of accepted){URL.revokeObjectURL(item.preview);urls.current.delete(item.preview);}setError((e as Error).message);}
  }
  async function remove(item:Upload) {
    if(item.status==="uploading"||running.current)return;
    setError("");
    try{
      // Failed initialization may not yet have created the document record.
      const response=await fetch(`${base}/${item.id}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason:"Removed before preparing voucher"})});
      const result=await response.json();if(!response.ok&&result.error!=="Document not found")throw new Error(result.error);
      URL.revokeObjectURL(item.preview);urls.current.delete(item.preview);publish(current.current.filter(i=>i.id!==item.id));
    }catch(e){setError((e as Error).message);}
  }
  const busy=items.some(i=>i.status==="uploading");
  return <div className="mt-5 space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-semibold">Document category<select aria-label="Document category" value={category} onChange={e=>setCategory(e.target.value)} className="mt-1 block rounded-xl border border-[var(--line)] bg-white px-3 py-2 text-sm font-normal">{VOUCHER_DOCUMENTS.map(value=><option key={value}>{value}</option>)}</select></label>
      <label className={`${secondaryButton} cursor-pointer`}>Upload supporting documents<input type="file" multiple accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" className="sr-only" aria-label="Upload supporting documents" onChange={e=>{if(e.target.files)add(e.target.files);e.target.value="";}} /></label>
    </div>
    <div className="rounded-xl border-2 border-dashed border-[var(--line)] bg-[var(--bg)] p-5 text-center text-sm text-[var(--muted)]" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();add(e.dataTransfer.files);}}>Drag documents here, or use the upload button. PDF, JPG and PNG · 10 MB per file · up to 10 files.</div>
    {error?<p role="alert" className="text-sm text-red-700">{error}</p>:null}
    <ul className="space-y-2">{items.map(item=><li key={item.id} className="rounded-xl border border-[var(--line)] p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0 flex-1"><p className="break-all font-semibold">{item.file.name}</p><p className="text-xs text-[var(--muted)]">{item.category} · {(item.file.size/1024/1024).toFixed(2)} MB · {item.status==="uploaded"?"Uploaded":item.status==="error"?"Upload failed":`${Math.floor(item.offset/item.file.size*100)}%`}</p></div>
        <div className="flex gap-3"><a className="font-semibold text-[var(--brand)]" href={item.preview} target="_blank" rel="noreferrer">Preview</a>{item.status==="error"?<button type="button" disabled={busy} className="font-semibold text-[var(--brand)]" onClick={()=>{update(item.id,{status:"waiting"});void queue();}}>Retry</button>:null}<button type="button" disabled={busy} className="text-[var(--muted)] disabled:opacity-40" onClick={()=>void remove(item)}>Remove</button></div></div>
      {item.status==="uploading"?<progress aria-label={`Uploading ${item.file.name}`} max={item.file.size} value={item.offset} className="mt-2 h-1.5 w-full accent-[var(--brand)]"/>:null}
      {item.error?<p role="alert" className="mt-2 text-red-700">{item.error}</p>:null}
    </li>)}</ul>
    {items.some(i=>i.status==="error")?<p className="text-xs text-[var(--muted)]">Retry or remove unfinished documents before preparing the voucher.</p>:null}
  </div>;
}

export function SavedVoucherDocuments({voucherId,documents}:{voucherId:string;documents:VoucherDocument[]}) {
  const router=useRouter();
  const request=useRef<string|null>(null);const [error,setError]=useState(""),[removing,setRemoving]=useState<string|null>(null),[reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const refresh=()=>router.refresh();
  async function remove() {if(!removing||!reason.trim())return;setBusy(true);setError("");try{await call(`${base}/${removing}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason})});setRemoving(null);refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6">
    <h2 className="font-display text-lg font-semibold">Supporting documents</h2>
    <p className="mt-1 text-sm text-[var(--muted)]">Admin access only. The prepared voucher remains unchanged; later document changes are recorded below.</p>
    {documents.filter(d=>d.status!=="removed").length?<ul className="mt-4 space-y-3">{documents.filter(d=>d.status!=="removed").map(doc=><li key={doc.id} className="rounded-xl border border-[var(--line)] p-3 text-sm"><p className="break-all font-semibold">{doc.name}</p><p className="mt-1 text-xs text-[var(--muted)]">{doc.category} · {(doc.byte_size/1024/1024).toFixed(2)} MB · {doc.uploaded_by_name} · {doc.uploaded_at?new Date(doc.uploaded_at).toLocaleString("en-GB",{timeZone:"Asia/Colombo"}):""}</p><div className="mt-2 flex gap-4"><a href={`${base}/${doc.id}`} target="_blank" rel="noreferrer" className="font-semibold text-[var(--brand)]">View</a><a href={`${base}/${doc.id}?download=1`} className="font-semibold text-[var(--brand)]">Download</a><button type="button" onClick={()=>{setRemoving(doc.id);setReason("");}} className="text-[var(--muted)]">Remove</button></div></li>)}</ul>:<p className="mt-4 text-sm text-[var(--muted)]">No supporting documents attached.</p>}
    {removing?<div className="mt-4 rounded-xl border border-[var(--line)] p-4"><label className="text-sm font-semibold">Reason for removal<input value={reason} maxLength={300} onChange={e=>setReason(e.target.value)} className="mt-2 block w-full rounded-xl border border-[var(--line)] px-3 py-2" /></label><div className="mt-3 flex gap-3"><button type="button" disabled={busy||!reason.trim()} className={secondaryButton} onClick={()=>void remove()}>Confirm removal</button><button type="button" disabled={busy} onClick={()=>setRemoving(null)}>Cancel</button></div></div>:null}
    {error?<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>:null}
    <DocumentUploader voucherId={voucherId} requestKey={()=>request.current??=crypto.randomUUID()} onUploaded={refresh}/>
    <button type="button" className={`${secondaryButton} mt-3`} onClick={refresh}>Refresh documents</button>
    {documents.length?<details className="mt-5"><summary className="cursor-pointer text-sm font-semibold">Document history</summary><ul className="mt-3 space-y-3 text-sm">{documents.map(d=><li key={d.id} className="rounded-xl bg-[var(--bg)] p-3"><p className="break-all font-semibold">{d.name} · {d.category}</p><p>Uploaded by {d.uploaded_by_name}{d.uploaded_at?` · ${new Date(d.uploaded_at).toLocaleString("en-GB",{timeZone:"Asia/Colombo"})}`:""}</p>{d.removed_at?<p>Removed by {d.removed_by_name} · {new Date(d.removed_at).toLocaleString("en-GB",{timeZone:"Asia/Colombo"})} · {d.removal_reason} <a href={`${base}/${d.id}?download=1`} className="text-[var(--brand)] underline">Original document</a></p>:null}</li>)}</ul></details>:null}
  </section>;
}
