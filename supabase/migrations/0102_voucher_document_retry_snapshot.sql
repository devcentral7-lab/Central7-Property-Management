-- Preserve the original document categories if a creation retry arrives after
-- an admin has subsequently removed an attachment from the prepared voucher.
begin;
create or replace function public.finance_create_payment_voucher_with_documents(p_data jsonb,p_request_key uuid,p_signature_id uuid) returns uuid
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare g finance.voucher_upload_groups%rowtype; v_id uuid; v_docs jsonb; v_payload jsonb:=p_data;
begin
  if not public.is_admin() then raise exception 'Only Admin can prepare payment vouchers'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_request_key::text,0));
  select * into g from finance.voucher_upload_groups where actor_id=auth.uid() and request_key=p_request_key for update;
  if found then
    if not g.sealed and g.expires_at<now() then raise exception 'Uploads expired. Start a new voucher'; end if;
    if exists(select 1 from finance.voucher_documents where group_id=g.id and status='pending') then raise exception 'Wait for every document to finish uploading, or remove failed uploads'; end if;
    select coalesce(jsonb_agg(distinct category),'[]') into v_docs from finance.voucher_documents where group_id=g.id and (status='uploaded' or (g.sealed and uploaded_at is not null));
    select jsonb_agg(distinct value order by value) into v_docs from jsonb_array_elements(coalesce(p_data->'supporting_documents','[]')||v_docs);
    v_payload:=jsonb_set(p_data,'{supporting_documents}',coalesce(v_docs,'[]'));
  end if;
  v_id:=public.finance_create_payment_voucher(v_payload,p_request_key,p_signature_id);
  if g.id is not null then
    if g.voucher_id is not null and g.voucher_id<>v_id then raise exception 'Upload session belongs to another voucher'; end if;
    update finance.voucher_upload_groups set voucher_id=v_id,sealed=true where id=g.id;
    update finance.voucher_documents set voucher_id=v_id where group_id=g.id and status='uploaded' and voucher_id is null;
  end if;
  return v_id;
end;$$;
revoke all on function public.finance_create_payment_voucher_with_documents(jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function public.finance_create_payment_voucher_with_documents(jsonb,uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
