begin;
alter table finance.payment_vouchers
  add column revision integer not null default 0 check (revision >= 0),
  add column updated_at timestamptz,
  add column updated_by uuid references public.profiles(id) on delete set null,
  add column updated_by_name text,
  add column archived_at timestamptz,
  add column archive_reason text;

create function public.finance_update_payment_voucher(p_id uuid, p_data jsonb, p_expected_revision integer) returns uuid
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare v finance.payment_vouchers%rowtype; v_after finance.payment_vouchers%rowtype;
  v_date date; v_amount numeric(14,2); v_docs text[]; v_payload jsonb; v_current jsonb; v_key text; v_name text;
begin
  if not public.is_admin() then raise exception 'Only Admin can edit payment vouchers'; end if;
  if p_expected_revision is null or p_expected_revision < 0 or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid voucher update'; end if;
  select * into v from finance.payment_vouchers where id=p_id and archived_at is null for update;
  if not found then raise exception 'Payment voucher not found'; end if;
  foreach v_key in array array['voucher_date','payee_name','contact_number','invoice_bill_no','payment_method','payment_reference','particulars','other_documents'] loop
    if p_data ? v_key and jsonb_typeof(p_data->v_key) is distinct from 'string' then raise exception 'Invalid voucher field: %',v_key; end if;
  end loop;
  if length(btrim(coalesce(p_data->>'payee_name',''))) not between 1 and 200 then raise exception 'Payee name is required (maximum 200 characters)'; end if;
  if coalesce(p_data->>'voucher_date','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Enter a valid voucher date'; end if;
  v_date:=(p_data->>'voucher_date')::date;
  if extract(year from v_date) not between 2000 and 2100 then raise exception 'Enter a valid voucher date'; end if;
  if coalesce(p_data->>'payment_method','') not in ('Cash','Cheque','Bank transfer') then raise exception 'Choose a payment method'; end if;
  if coalesce(p_data->>'amount','') !~ '^\d{1,12}(\.\d{1,2})?$' then raise exception 'Enter a positive amount with up to two decimal places'; end if;
  v_amount:=(p_data->>'amount')::numeric;
  if v_amount<=0 then raise exception 'Amount must be greater than zero'; end if;
  if length(coalesce(p_data->>'contact_number',''))>50 or length(coalesce(p_data->>'invoice_bill_no',''))>100 or length(coalesce(p_data->>'payment_reference',''))>100 or length(coalesce(p_data->>'particulars',''))>4000 or length(coalesce(p_data->>'other_documents',''))>1000 then raise exception 'Voucher details exceed the allowed length'; end if;
  if p_data->>'payment_method' in ('Cheque','Bank transfer') and btrim(coalesce(p_data->>'payment_reference',''))='' then raise exception 'Cheque number or transfer reference is required'; end if;
  if jsonb_typeof(coalesce(p_data->'supporting_documents','[]')) is distinct from 'array' then raise exception 'Invalid supporting documents'; end if;
  if jsonb_array_length(coalesce(p_data->'supporting_documents','[]'))>20 then raise exception 'Invalid supporting documents'; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(p_data->'supporting_documents','[]')) e where jsonb_typeof(e) is distinct from 'string' or e#>>'{}' not in ('Invoice / bill','Receipt','Agreement','Approval email','Other')) then raise exception 'Invalid supporting documents'; end if;
  select coalesce(array_agg(distinct d order by d),'{}') into v_docs from jsonb_array_elements_text(coalesce(p_data->'supporting_documents','[]')) d;
  if 'Other'=any(v_docs) and btrim(coalesce(p_data->>'other_documents',''))='' then raise exception 'Describe the other supporting documents'; end if;
  if not('Other'=any(v_docs)) and btrim(coalesce(p_data->>'other_documents',''))<>'' then raise exception 'Select Other for the additional documents'; end if;
  v_payload:=jsonb_build_object('voucher_date',v_date,'payee_name',btrim(p_data->>'payee_name'),
    'contact_number',nullif(btrim(p_data->>'contact_number'),''),'invoice_bill_no',nullif(btrim(p_data->>'invoice_bill_no'),''),
    'payment_method',p_data->>'payment_method','payment_reference',nullif(btrim(p_data->>'payment_reference'),''),
    'amount',v_amount,'particulars',nullif(btrim(p_data->>'particulars'),''),'supporting_documents',v_docs,
    'other_documents',nullif(btrim(p_data->>'other_documents'),''));
  select jsonb_object_agg(key,value) into v_current from jsonb_each(to_jsonb(v)) where key=any(array['voucher_date','payee_name','contact_number','invoice_bill_no','payment_method','payment_reference','amount','particulars','supporting_documents','other_documents']);
  -- A retried successful save does not duplicate the edit or its audit event.
  if v_current=v_payload then return v.id; end if;
  if v.revision<>p_expected_revision then raise exception 'This voucher was changed by another admin. Reload it before saving'; end if;
  v_name:=public.current_display_name();
  update finance.payment_vouchers set voucher_date=v_date,payee_name=v_payload->>'payee_name',contact_number=v_payload->>'contact_number',
    invoice_bill_no=v_payload->>'invoice_bill_no',payment_method=v_payload->>'payment_method',payment_reference=v_payload->>'payment_reference',
    amount=v_amount,particulars=v_payload->>'particulars',supporting_documents=v_docs,other_documents=v_payload->>'other_documents',
    revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid(),updated_by_name=v_name
    where id=v.id returning * into v_after;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
    values('finance','payment_voucher_updated',auth.uid(),v_name,'staff','payment_voucher',v.id::text,v.voucher_no,
      'Updated payment voucher '||v.voucher_no,jsonb_build_object('before',v_current,'after',v_payload,'revision',v_after.revision));
  return v.id;
end;$$;
revoke all on function public.finance_update_payment_voucher(uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function public.finance_update_payment_voucher(uuid,jsonb,integer) to authenticated;

create or replace function public.finance_payment_vouchers(p_query text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,finance,pg_temp as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'Only Admin can view payment vouchers'; end if;
  with filtered as (select * from finance.payment_vouchers where archived_at is null and (coalesce(btrim(p_query),'')='' or strpos(lower(concat_ws(' ',voucher_no,payee_name,invoice_bill_no,payment_reference)),lower(left(btrim(p_query),100)))>0)),
  meta as (select count(*) total,least(greatest(1,coalesce(p_page,1)),greatest(1,ceil(count(*)/25.0)::integer)) page from filtered),
  page_rows as (select id,voucher_no,voucher_date,payee_name,payment_method,amount,prepared_by_name,prepared_at from filtered order by prepared_at desc,id desc limit 25 offset ((select page from meta)-1)*25)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(r) order by prepared_at desc,id desc) from page_rows r),'[]'),'total',(select total from meta),'page',(select page from meta)) into v_result;
  return v_result;
end;$$;
create or replace function public.finance_get_payment_voucher(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,finance,pg_temp as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'Only Admin can view payment vouchers'; end if;
  select (to_jsonb(v)-'request_payload'-'request_key'-'archive_reason'-'archived_at')||jsonb_build_object('signature_data',a.png_data)
    into v_result from finance.payment_vouchers v join finance.voucher_signature_assets a on a.id=v.signature_asset_id where v.id=p_id and v.archived_at is null;
  return v_result;
end;$$;
notify pgrst,'reload schema';
commit;
