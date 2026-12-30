begin;
create table finance.voucher_signature_assets (
  id uuid primary key default gen_random_uuid(),
  png_data text not null check(length(png_data) between 100 and 200000 and png_data like 'data:image/png;base64,%'),
  fingerprint text generated always as (md5(png_data)) stored unique,
  created_at timestamptz not null default clock_timestamp()
);
create sequence finance.payment_voucher_number_seq;
create table finance.payment_vouchers (
  id uuid primary key default gen_random_uuid(),
  voucher_no text not null unique,
  voucher_date date not null,
  payee_name text not null,
  contact_number text,
  invoice_bill_no text,
  payment_method text not null check(payment_method in ('Cash','Cheque','Bank transfer')),
  payment_reference text,
  amount numeric(14,2) not null check(amount>0),
  particulars text,
  supporting_documents text[] not null default '{}',
  other_documents text,
  prepared_by uuid references public.profiles(id) on delete set null,
  prepared_by_name text not null,
  prepared_at timestamptz not null,
  prepared_on date not null,
  signature_asset_id uuid not null references finance.voucher_signature_assets(id),
  request_key uuid not null,
  request_payload jsonb not null,
  unique(prepared_by,request_key)
);
create index payment_vouchers_prepared_idx on finance.payment_vouchers(prepared_at desc,id desc);
alter table finance.payment_vouchers enable row level security;
alter table finance.voucher_signature_assets enable row level security;
revoke all on finance.payment_vouchers,finance.voucher_signature_assets from public,anon,authenticated;
revoke all on sequence finance.payment_voucher_number_seq from public,anon,authenticated;
grant all on finance.payment_vouchers,finance.voucher_signature_assets to service_role;
grant all on sequence finance.payment_voucher_number_seq to service_role;

-- Only the application server can register the existing company signature.
create function public.finance_register_voucher_signature(p_png_data text) returns uuid
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare v_id uuid; v_bytes bytea;
begin
  if p_png_data is null or length(p_png_data) not between 100 and 200000 or p_png_data !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' then raise exception 'Invalid company signature'; end if;
  v_bytes:=decode(substr(p_png_data,23),'base64');
  if encode(substring(v_bytes from 1 for 8),'hex') <> '89504e470d0a1a0a' then raise exception 'Invalid company signature'; end if;
  insert into finance.voucher_signature_assets(png_data) values(p_png_data)
    on conflict(fingerprint) do nothing returning id into v_id;
  if v_id is null then select id into v_id from finance.voucher_signature_assets where fingerprint=md5(p_png_data) and png_data=p_png_data; end if;
  if v_id is null then raise exception 'Could not register company signature'; end if;
  return v_id;
end;$$;
revoke all on function public.finance_register_voucher_signature(text) from public,anon,authenticated;
grant execute on function public.finance_register_voucher_signature(text) to service_role;

create function public.finance_create_payment_voucher(p_data jsonb,p_request_key uuid,p_signature_id uuid) returns uuid
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare
  v_id uuid; v_no text; v_date date; v_amount numeric(14,2); v_docs text[]; v_payload jsonb;
  v_name text; v_at timestamptz:=clock_timestamp(); v_existing finance.payment_vouchers%rowtype; v_key text; v_sequence text;
begin
  if not public.is_admin() then raise exception 'Only Admin can prepare payment vouchers'; end if;
  if p_request_key is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid voucher submission'; end if;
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
  -- Serialize retries for this admin and submission, without blocking other vouchers.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_request_key::text,0));
  select * into v_existing from finance.payment_vouchers where prepared_by=auth.uid() and request_key=p_request_key;
  if found then
    if v_existing.request_payload<>v_payload then raise exception 'This submission already created a voucher. Open it before preparing another'; end if;
    return v_existing.id;
  end if;
  if not exists(select 1 from finance.voucher_signature_assets where id=p_signature_id) then raise exception 'Company signature is unavailable'; end if;
  v_name:=public.current_display_name();
  if nullif(btrim(v_name),'') is null then raise exception 'Your admin profile needs a name'; end if;
  v_sequence:=nextval('finance.payment_voucher_number_seq')::text;
  v_no:='PV-'||to_char(v_at at time zone 'Asia/Colombo','YYYY')||'-'||lpad(v_sequence,greatest(6,length(v_sequence)),'0');
  insert into finance.payment_vouchers(voucher_no,voucher_date,payee_name,contact_number,invoice_bill_no,payment_method,payment_reference,amount,particulars,supporting_documents,other_documents,prepared_by,prepared_by_name,prepared_at,prepared_on,signature_asset_id,request_key,request_payload)
  values(v_no,v_date,v_payload->>'payee_name',v_payload->>'contact_number',v_payload->>'invoice_bill_no',v_payload->>'payment_method',v_payload->>'payment_reference',v_amount,v_payload->>'particulars',v_docs,v_payload->>'other_documents',auth.uid(),v_name,v_at,(v_at at time zone 'Asia/Colombo')::date,p_signature_id,p_request_key,v_payload) returning id into v_id;
  insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,subject_label,summary,details)
    values('finance','payment_voucher_created',auth.uid(),v_name,'staff','payment_voucher',v_id::text,v_no,'Prepared payment voucher '||v_no,jsonb_build_object('amount',v_amount,'payment_method',p_data->>'payment_method'));
  return v_id;
end;$$;

create function public.finance_payment_vouchers(p_query text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,finance,pg_temp as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'Only Admin can view payment vouchers'; end if;
  with filtered as (select * from finance.payment_vouchers where coalesce(btrim(p_query),'')='' or strpos(lower(concat_ws(' ',voucher_no,payee_name,invoice_bill_no,payment_reference)),lower(left(btrim(p_query),100)))>0),
  meta as (select count(*) total,least(greatest(1,coalesce(p_page,1)),greatest(1,ceil(count(*)/25.0)::integer)) page from filtered),
  page_rows as (select id,voucher_no,voucher_date,payee_name,payment_method,amount,prepared_by_name,prepared_at from filtered order by prepared_at desc,id desc limit 25 offset ((select page from meta)-1)*25)
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(r) order by prepared_at desc,id desc) from page_rows r),'[]'),'total',(select total from meta),'page',(select page from meta)) into v_result;
  return v_result;
end;$$;
create function public.finance_get_payment_voucher(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,finance,pg_temp as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'Only Admin can view payment vouchers'; end if;
  select (to_jsonb(v)-'request_payload'-'request_key')||jsonb_build_object('signature_data',a.png_data)
    into v_result from finance.payment_vouchers v join finance.voucher_signature_assets a on a.id=v.signature_asset_id where v.id=p_id;
  return v_result;
end;$$;
revoke all on function public.finance_create_payment_voucher(jsonb,uuid,uuid),public.finance_payment_vouchers(text,integer),public.finance_get_payment_voucher(uuid) from public,anon,authenticated;
grant execute on function public.finance_create_payment_voucher(jsonb,uuid,uuid),public.finance_payment_vouchers(text,integer),public.finance_get_payment_voucher(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
