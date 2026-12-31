begin;
create table finance.drive_settings (
  singleton boolean primary key default true check(singleton),
  folder_id text not null check(folder_id ~ '^[A-Za-z0-9_-]{10,200}$')
);
create table finance.voucher_upload_groups (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id),
  request_key uuid not null,
  folder_id text,
  folder_year integer not null default extract(year from now() at time zone 'Asia/Colombo'),
  voucher_id uuid references finance.payment_vouchers(id),
  sealed boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '2 days',
  unique(actor_id,request_key)
);
create table finance.voucher_documents (
  id uuid primary key,
  group_id uuid not null references finance.voucher_upload_groups(id),
  voucher_id uuid references finance.payment_vouchers(id),
  drive_file_id text not null unique,
  name text not null check(length(name) between 1 and 200),
  mime_type text not null check(mime_type in ('application/pdf','image/jpeg','image/png')),
  byte_size integer not null check(byte_size between 1 and 10485760),
  category text not null check(category in ('Invoice / bill','Receipt','Agreement','Approval email','Other')),
  status text not null default 'pending' check(status in ('pending','uploaded','removed')),
  session_url text,
  uploaded_bytes integer not null default 0,
  lease_until timestamptz,
  uploaded_by uuid not null references public.profiles(id),
  uploaded_by_name text not null,
  uploaded_at timestamptz,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_name text,
  removal_reason text,
  check(uploaded_bytes between 0 and byte_size)
);
create index voucher_documents_voucher_idx on finance.voucher_documents(voucher_id,created_at);
create index voucher_documents_group_idx on finance.voucher_documents(group_id);
alter table finance.drive_settings enable row level security;
alter table finance.voucher_upload_groups enable row level security;
alter table finance.voucher_documents enable row level security;
revoke all on finance.drive_settings,finance.voucher_upload_groups,finance.voucher_documents from public,anon,authenticated;
grant all on finance.drive_settings,finance.voucher_upload_groups,finance.voucher_documents to service_role;

-- Credentials and resumable session URLs are accessible only to the app server.
create function public.finance_drive_root() returns text language sql stable security definer
set search_path=finance,pg_temp as $$select folder_id from finance.drive_settings where singleton$$;
revoke all on function public.finance_drive_root() from public,anon,authenticated;
grant execute on function public.finance_drive_root() to service_role;

create function public.finance_voucher_document_service(p_op text,p_actor uuid,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare g finance.voucher_upload_groups%rowtype; d finance.voucher_documents%rowtype;
  v_name text; v_id uuid; v_count integer; v_result jsonb; v_key uuid;
begin
  select display_name into v_name from public.profiles where id=p_actor and role='Admin' and active;
  if not found then raise exception 'Only active admins can access voucher documents'; end if;
  if p_op='reserve' then
    v_key:=(p_data->>'request_key')::uuid;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||v_key::text,0));
    select * into g from finance.voucher_upload_groups where actor_id=p_actor and request_key=v_key for update;
    if not found then
      if p_data->>'voucher_id' is not null and not exists(select 1 from finance.payment_vouchers where id=(p_data->>'voucher_id')::uuid) then raise exception 'Voucher not found'; end if;
      insert into finance.voucher_upload_groups(actor_id,request_key,voucher_id) values(p_actor,v_key,(p_data->>'voucher_id')::uuid) returning * into g;
    end if;
    if g.sealed or g.expires_at<now() or g.voucher_id is distinct from (p_data->>'voucher_id')::uuid then raise exception 'Upload session has closed. Open the voucher to add documents'; end if;
    select * into d from finance.voucher_documents where id=(p_data->>'id')::uuid;
    if found then
      if d.group_id<>g.id or d.name<>p_data->>'name' or d.mime_type<>p_data->>'mime_type' or d.byte_size<>(p_data->>'byte_size')::integer or d.category<>p_data->>'category' or d.status='removed' then raise exception 'Upload details do not match'; end if;
    else
      if g.voucher_id is not null then
        perform pg_advisory_xact_lock(hashtextextended(g.voucher_id::text,1));
        select count(*) into v_count from finance.voucher_documents x join finance.voucher_upload_groups y on y.id=x.group_id where y.voucher_id=g.voucher_id and x.status<>'removed';
      else
        select count(*) into v_count from finance.voucher_documents where group_id=g.id and status<>'removed';
      end if;
      if v_count>=10 then raise exception 'A voucher can have up to 10 supporting documents'; end if;
      if (select count(*) from finance.voucher_documents where uploaded_by=p_actor and voucher_id is null and status<>'removed')>=50 then raise exception 'Finish or remove your previous document uploads first'; end if;
      insert into finance.voucher_documents(id,group_id,drive_file_id,name,mime_type,byte_size,category,uploaded_by,uploaded_by_name)
      values((p_data->>'id')::uuid,g.id,p_data->>'drive_file_id',p_data->>'name',p_data->>'mime_type',(p_data->>'byte_size')::integer,p_data->>'category',p_actor,v_name) returning * into d;
    end if;
  elsif p_op='list' then
    if not exists(select 1 from finance.payment_vouchers where id=(p_data->>'voucher_id')::uuid) then raise exception 'Voucher not found'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'mime_type',mime_type,'byte_size',byte_size,'category',category,'status',status,
      'uploaded_by_name',uploaded_by_name,'uploaded_at',uploaded_at,'removed_at',removed_at,'removed_by_name',removed_by_name,'removal_reason',removal_reason) order by created_at),'[]') into v_result
      from finance.voucher_documents where voucher_id=(p_data->>'voucher_id')::uuid;
    return v_result;
  elsif p_op='prepared' then
    select jsonb_build_object('folder_id',g1.folder_id,'voucher_no',v.voucher_no) into v_result
      from finance.voucher_upload_groups g1 join finance.payment_vouchers v on v.id=g1.voucher_id
      where g1.actor_id=p_actor and g1.request_key=(p_data->>'request_key')::uuid;
    return v_result;
  else
    select * into d from finance.voucher_documents where id=(p_data->>'id')::uuid;
    if not found then raise exception 'Document not found'; end if;
    select * into g from finance.voucher_upload_groups where id=d.group_id for update;
    select * into d from finance.voucher_documents where id=d.id for update;
    if d.voucher_id is null and g.actor_id<>p_actor then raise exception 'Document not found'; end if;
    if p_op='get' then null;
    elsif p_op='folder' then
      if g.folder_id is null then update finance.voucher_upload_groups set folder_id=p_data->>'folder_id' where id=g.id returning * into g; end if;
    elsif p_op='session' then
      if d.status<>'pending' or g.sealed or g.expires_at<now() then raise exception 'Upload session has closed'; end if;
      update finance.voucher_documents set session_url=p_data->>'session_url' where id=d.id returning * into d;
    elsif p_op='lease' then
      if d.status<>'pending' or g.sealed or g.expires_at<now() then raise exception 'Upload session has closed'; end if;
      if d.lease_until>clock_timestamp() then raise exception 'Upload busy. Please retry'; end if;
      update finance.voucher_documents set lease_until=clock_timestamp()+interval '90 seconds' where id=d.id returning * into d;
    elsif p_op='progress' then
      if d.status<>'pending' or g.sealed then raise exception 'Upload session has closed'; end if;
      update finance.voucher_documents set uploaded_bytes=greatest(uploaded_bytes,(p_data->>'offset')::integer),lease_until=null where id=d.id returning * into d;
    elsif p_op='complete' then
      if d.status='uploaded' then null;
      elsif d.status<>'pending' or g.sealed then raise exception 'Upload session has closed';
      else
        update finance.voucher_documents set status='uploaded',uploaded_bytes=byte_size,uploaded_at=clock_timestamp(),session_url=null,lease_until=null,voucher_id=g.voucher_id where id=d.id returning * into d;
        insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,summary,details)
        values('finance','voucher_document_uploaded',p_actor,v_name,'staff','payment_voucher',coalesce(g.voucher_id::text,g.id::text),'Uploaded supporting document',jsonb_build_object('document_id',d.id,'name',d.name,'category',d.category));
      end if;
    elsif p_op='remove' then
      if d.status<>'removed' then
        if d.lease_until>clock_timestamp() then raise exception 'Upload busy. Please retry'; end if;
        if g.sealed and d.voucher_id is null then raise exception 'Upload session has closed'; end if;
        if length(btrim(coalesce(p_data->>'reason',''))) not between 1 and 300 then raise exception 'Enter a removal reason (maximum 300 characters)'; end if;
        update finance.voucher_documents set status='removed',removed_at=clock_timestamp(),removed_by_name=v_name,removal_reason=btrim(p_data->>'reason'),session_url=null where id=d.id returning * into d;
        insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_id,summary,details)
        values('finance','voucher_document_removed',p_actor,v_name,'staff','payment_voucher',coalesce(d.voucher_id::text,g.id::text),'Removed supporting document',jsonb_build_object('document_id',d.id,'name',d.name,'reason',d.removal_reason));
      end if;
    else raise exception 'Unknown document operation'; end if;
  end if;
  return to_jsonb(d)||jsonb_build_object('folder_id',g.folder_id,'folder_year',g.folder_year,'request_key',g.request_key,'group_id',g.id,'group_voucher_id',g.voucher_id);
end;$$;
revoke all on function public.finance_voucher_document_service(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finance_voucher_document_service(text,uuid,jsonb) to service_role;

create function public.finance_get_payment_voucher_folder(p_id uuid) returns text
language sql stable security definer set search_path=finance,pg_temp as $$select voucher_no from finance.payment_vouchers where id=p_id$$;
revoke all on function public.finance_get_payment_voucher_folder(uuid) from public,anon,authenticated;
grant execute on function public.finance_get_payment_voucher_folder(uuid) to service_role;

create function public.finance_create_payment_voucher_with_documents(p_data jsonb,p_request_key uuid,p_signature_id uuid) returns uuid
language plpgsql security definer set search_path=public,finance,pg_temp as $$
declare g finance.voucher_upload_groups%rowtype; v_id uuid; v_docs jsonb; v_payload jsonb:=p_data;
begin
  if not public.is_admin() then raise exception 'Only Admin can prepare payment vouchers'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_request_key::text,0));
  select * into g from finance.voucher_upload_groups where actor_id=auth.uid() and request_key=p_request_key for update;
  if found then
    if not g.sealed and g.expires_at<now() then raise exception 'Uploads expired. Start a new voucher'; end if;
    if exists(select 1 from finance.voucher_documents where group_id=g.id and status='pending') then raise exception 'Wait for every document to finish uploading, or remove failed uploads'; end if;
    select coalesce(jsonb_agg(distinct category),'[]') into v_docs from finance.voucher_documents where group_id=g.id and status='uploaded';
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
