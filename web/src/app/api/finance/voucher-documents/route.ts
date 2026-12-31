import {beginVoucherDocument,checkDocumentOrigin,documentAdmin,documentResponseError} from "@/lib/voucher-documents";
export const runtime="nodejs";
export const maxDuration=60;
export async function POST(request:Request) {
  try{checkDocumentOrigin(request);const actor=await documentAdmin();const body=await request.text();if(body.length>3000)return Response.json({error:"Invalid upload details"},{status:400});return Response.json(await beginVoucherDocument(JSON.parse(body),actor.id),{headers:{"Cache-Control":"no-store"}});}
  catch(error){return documentResponseError(error);}
}
