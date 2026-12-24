-- Confidential documents are kept outside the public/agent photo and attachment system.
begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('property-documents','property-documents',false,26214400,array[
  'application/pdf','image/jpeg','image/png','image/webp','image/tiff','application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

create function public.can_manage_property_documents(p_property_id uuid,p_actor_id uuid default auth.uid()) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.profiles actor join public.properties property on property.id=p_property_id
    where actor.id=p_actor_id and actor.active and actor.role::text in ('Admin','User')
      and (actor.role::text='Admin' or property.created_by=actor.id))
$$;
revoke all on function public.can_manage_property_documents(uuid,uuid) from public,anon,authenticated;
grant execute on function public.can_manage_property_documents(uuid,uuid) to authenticated,service_role;

create table public.property_documents (
  id uuid primary key,
  property_id uuid not null references public.properties(id),
  category text not null check(category in ('Deed','Survey Plan','Building Plan','Certificate of Conformity (COC)','Title Report','Valuation Report','Approved Plan','Other Legal / Confidential')),
  file_name text not null check(length(btrim(file_name)) between 1 and 200 and file_name !~ '[[:cntrl:]/\\]'),
  mime_type text not null,
  size_bytes bigint not null check(size_bytes between 1 and 26214400),
  storage_path text not null unique,
  status text not null default 'pending' check(status in ('pending','ready','deleting','deleted')),
  uploaded_by uuid not null references public.profiles(id),
  uploaded_by_name text not null,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  deleted_at timestamptz
);
create index property_documents_property_idx on public.property_documents(property_id,created_at desc,id);
create table public.property_document_events (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.property_documents(id),
  property_id uuid not null references public.properties(id),
  action text not null check(action in ('uploaded','downloaded','removed')),
  actor_id uuid not null references public.profiles(id),
  actor_name text not null,
  occurred_at timestamptz not null default now()
);
create index property_document_events_property_idx on public.property_document_events(property_id,occurred_at desc);
alter table public.property_documents enable row level security;
alter table public.property_document_events enable row level security;
create policy property_documents_read on public.property_documents for select to authenticated
  using(public.can_manage_property_documents(property_id));
create policy property_document_events_read on public.property_document_events for select to authenticated
  using(public.can_manage_property_documents(property_id));
revoke all on public.property_documents,public.property_document_events from public,anon,authenticated;
grant select on public.property_documents,public.property_document_events to authenticated;
grant all on public.property_documents,public.property_document_events to service_role;

create function public.can_read_property_document_object(p_path text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.property_documents d where d.storage_path=p_path
    and (d.status='ready' or d.status='pending' and d.uploaded_by=auth.uid())
    and public.can_manage_property_documents(d.property_id))
$$;
create function public.can_upload_property_document_object(p_path text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.property_documents d where d.storage_path=p_path
    and d.status='pending' and d.uploaded_by=auth.uid() and d.created_at>now()-interval '2 hours'
    and public.can_manage_property_documents(d.property_id))
$$;
revoke all on function public.can_read_property_document_object(text),public.can_upload_property_document_object(text) from public,anon,authenticated;
grant execute on function public.can_read_property_document_object(text),public.can_upload_property_document_object(text) to anon,authenticated,service_role;
create policy confidential_property_documents_insert on storage.objects for insert to authenticated with check (
  bucket_id='property-documents' and public.can_upload_property_document_object(name));
create policy confidential_property_documents_select on storage.objects for select to authenticated using (
  bucket_id='property-documents' and public.can_read_property_document_object(name));
-- Restrictive guards keep this bucket private even if another application's storage
-- policies broadly allow reads or writes. Other buckets retain their existing rules.
create policy confidential_documents_read_guard on storage.objects as restrictive for select to public
  using(bucket_id<>'property-documents' or public.can_read_property_document_object(name));
create policy confidential_documents_insert_guard on storage.objects as restrictive for insert to public
  with check(bucket_id<>'property-documents' or public.can_upload_property_document_object(name));
create policy confidential_documents_update_guard on storage.objects as restrictive for update to public
  using(bucket_id<>'property-documents') with check(bucket_id<>'property-documents');
create policy confidential_documents_delete_guard on storage.objects as restrictive for delete to public
  using(bucket_id<>'property-documents');
create policy confidential_documents_bucket_update_guard on storage.buckets as restrictive for update to public
  using(id<>'property-documents') with check(id<>'property-documents');
create policy confidential_documents_bucket_delete_guard on storage.buckets as restrictive for delete to public
  using(id<>'property-documents');

create function public.reserve_property_document(p_id uuid,p_property_id uuid,p_category text,p_file_name text,p_size_bytes bigint) returns public.property_documents
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor public.profiles; doc public.property_documents; ext text; mime text; begin
  if not public.can_manage_property_documents(p_property_id) then raise exception 'Not allowed to manage these documents'; end if;
  select * into strict actor from public.profiles where id=auth.uid();
  perform 1 from public.properties where id=p_property_id for update;
  ext:=lower(substring(p_file_name from '\.([^.]+)$'));
  mime:=case ext when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
    when 'png' then 'image/png' when 'webp' then 'image/webp' when 'tif' then 'image/tiff' when 'tiff' then 'image/tiff'
    when 'doc' then 'application/msword' when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when 'xls' then 'application/vnd.ms-excel' when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' end;
  if mime is null then raise exception 'Choose a supported document file'; end if;
  select * into doc from public.property_documents where id=p_id for update;
  if doc.id is not null then
    if doc.property_id<>p_property_id or doc.uploaded_by<>actor.id or doc.category<>p_category or doc.file_name<>p_file_name or doc.size_bytes<>p_size_bytes or doc.status not in ('pending','ready') then
      raise exception 'This upload cannot be reused. Attach the document again.';
    end if;
    if doc.status='pending' and doc.created_at<now()-interval '2 hours' then raise exception 'This upload expired. Attach the document again.'; end if;
    return doc;
  end if;
  if (select count(*) from public.property_documents where property_id=p_property_id and (status in ('ready','deleting') or status='pending' and created_at>now()-interval '1 day'))>=100 then raise exception 'This property has reached its document limit'; end if;
  insert into public.property_documents(id,property_id,category,file_name,mime_type,size_bytes,storage_path,uploaded_by,uploaded_by_name)
  values(p_id,p_property_id,p_category,p_file_name,mime,p_size_bytes,p_property_id::text||'/'||p_id::text||'.'||ext,actor.id,actor.display_name) returning * into doc;
  return doc;
end $$;
revoke all on function public.reserve_property_document(uuid,uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.reserve_property_document(uuid,uuid,text,text,bigint) to authenticated;

-- Only the server may publish a file after checking its actual bytes, size and MIME.
create function public.manage_property_document(p_action text,p_id uuid,p_actor_id uuid) returns public.property_documents
language plpgsql security definer set search_path=public,pg_temp as $$
declare doc public.property_documents; actor text; object_metadata jsonb; begin
  select * into doc from public.property_documents where id=p_id for update;
  if doc.id is null or not public.can_manage_property_documents(doc.property_id,p_actor_id) then raise exception 'Document not found or not allowed'; end if;
  select display_name into actor from public.profiles where id=p_actor_id;
  if p_action='complete' then
    if doc.status='ready' then return doc; end if;
    if doc.status<>'pending' or doc.uploaded_by<>p_actor_id or doc.created_at<now()-interval '2 hours' then raise exception 'This upload cannot be completed'; end if;
    select metadata into object_metadata from storage.objects where bucket_id='property-documents' and name=doc.storage_path;
    if object_metadata is null or (object_metadata->>'size')::bigint is distinct from doc.size_bytes or object_metadata->>'mimetype' is distinct from doc.mime_type then raise exception 'Uploaded document does not match its expected size or type'; end if;
    update public.property_documents set status='ready',ready_at=now() where id=p_id returning * into doc;
    insert into public.property_document_events(document_id,property_id,action,actor_id,actor_name) values(doc.id,doc.property_id,'uploaded',p_actor_id,actor);
  elsif p_action='start_remove' then
    if doc.status='deleted' then return doc; end if;
    update public.property_documents set status='deleting' where id=p_id returning * into doc;
  elsif p_action='finish_remove' then
    if doc.status='deleted' then return doc; end if;
    if doc.status<>'deleting' or exists(select 1 from storage.objects where bucket_id='property-documents' and name=doc.storage_path) then raise exception 'Remove the stored document before completing removal'; end if;
    update public.property_documents set status='deleted',deleted_at=now() where id=p_id returning * into doc;
    insert into public.property_document_events(document_id,property_id,action,actor_id,actor_name) values(doc.id,doc.property_id,'removed',p_actor_id,actor);
  elsif p_action='download' then
    if doc.status<>'ready' then raise exception 'Document is not available'; end if;
    insert into public.property_document_events(document_id,property_id,action,actor_id,actor_name) values(doc.id,doc.property_id,'downloaded',p_actor_id,actor);
  else raise exception 'Invalid document action'; end if;
  return doc;
end $$;
revoke all on function public.manage_property_document(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.manage_property_document(text,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
