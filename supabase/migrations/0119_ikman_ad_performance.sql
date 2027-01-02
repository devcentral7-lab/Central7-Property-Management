-- Manually supplied Ikman figures, with confirmed system publications added once.
begin;

create table public.ikman_ad_metrics (
  ref_no text primary key references public.properties(ref_no) on delete cascade,
  views bigint check(views between 0 and 2147483647),
  leads bigint check(leads between 0 and 2147483647),
  prior_publications bigint check(prior_publications between 0 and 2147483647),
  revision bigint not null default 0,
  updated_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_by_name text
);
alter table public.ikman_ad_metrics enable row level security;
revoke all on public.ikman_ad_metrics from public,anon,authenticated;
grant select on public.ikman_ad_metrics to authenticated;
grant all on public.ikman_ad_metrics to service_role;
create policy ikman_ad_metrics_admin_read on public.ikman_ad_metrics for select to authenticated using(public.is_admin());

-- Spreadsheet decisions are not evidence that an ad was actually published.
-- Keep those properties in the report, without counting those rows as publications.
create view public.ikman_ad_performance as
with refs as (
  select ref_no from public.ikman_republish_items
  union select matched_ref_no from public.ikman_spreadsheet_history where reference_state='matched'
  union select ref_no from public.ikman_ad_metrics
), completed as (
  select ref_no,count(*) completed_count from public.ikman_republish_items where status='republished' group by ref_no
)
select p.ref_no,
  concat_ws(' · ',p.property_type,p.opportunity_type,p.city,nullif(p.address,'')) description,
  coalesce((select i.owner_name from public.ikman_republish_items i where i.ref_no=p.ref_no
    and nullif(i.owner_name,'') is not null order by i.created_at desc,i.id desc limit 1),p.created_by_name) agent,
  m.views,m.leads,coalesce(c.completed_count,0) completed_count,
  coalesce(m.prior_publications,0)+coalesce(c.completed_count,0) published_count,
  (m.prior_publications is not null) publication_total_known,
  coalesce(m.revision,0) revision,m.updated_at,m.updated_by_name
from refs r join public.properties p on p.ref_no=r.ref_no
left join completed c on c.ref_no=p.ref_no left join public.ikman_ad_metrics m on m.ref_no=p.ref_no;
revoke all on public.ikman_ad_performance from public,anon,authenticated;

create function public.ikman_ad_performance_for_refs(p_refs text[]) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if coalesce(cardinality(p_refs),0)>50 then raise exception 'Select at most 50 properties'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(r) order by ref_no),'[]') from public.ikman_ad_performance r where ref_no=any(p_refs));
end;$$;

create function public.ikman_ad_performance_page(p_query text default '',p_status text default '',p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_q text:=left(btrim(coalesce(p_query,'')),100); v_page integer:=greatest(1,coalesce(p_page,1)); v_total bigint; v_rows jsonb;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if coalesce(p_status,'')<>'' and p_status not in ('pending_owner','approved_by_owner','approved_by_admin','declined_by_owner','declined_by_admin','republished','cancelled') then
    raise exception 'Choose a valid Ikman status';
  end if;
  select count(*) into v_total from public.ikman_ad_performance r
    where (v_q='' or strpos(lower(concat_ws(' ',r.ref_no,r.description,r.agent)),lower(v_q))>0)
    and (coalesce(p_status,'')='' or exists(select 1 from public.ikman_republish_items i where i.ref_no=r.ref_no and i.status::text=p_status));
  select coalesce(jsonb_agg(to_jsonb(r) order by r.ref_no),'[]') into v_rows from (
    select r.* from public.ikman_ad_performance r
    where (v_q='' or strpos(lower(concat_ws(' ',r.ref_no,r.description,r.agent)),lower(v_q))>0)
    and (coalesce(p_status,'')='' or exists(select 1 from public.ikman_republish_items i where i.ref_no=r.ref_no and i.status::text=p_status))
    order by r.ref_no limit 50 offset (v_page::bigint-1)*50
  ) r;
  return jsonb_build_object('rows',v_rows,'total',v_total,'page',v_page);
end;$$;

create function public.save_ikman_ad_performance(p_ref_no text,p_views bigint,p_leads bigint,p_published bigint,p_revision bigint,p_completed bigint) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_old public.ikman_ad_metrics%rowtype; v_completed bigint; v_prior bigint; v_new jsonb;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  if p_revision is null or p_completed is null then raise exception 'Refresh the ad figures before saving'; end if;
  if (p_views is not null and (p_views<0 or p_views>2147483647))
    or (p_leads is not null and (p_leads<0 or p_leads>2147483647))
    or (p_published is not null and (p_published<0 or p_published>2147483647)) then
    raise exception 'Figures must be whole numbers between 0 and 2147483647';
  end if;
  if not exists(select 1 from public.ikman_ad_performance where ref_no=p_ref_no) then raise exception 'Ikman property not found'; end if;
  insert into public.ikman_ad_metrics(ref_no) values(p_ref_no) on conflict do nothing;
  select * into v_old from public.ikman_ad_metrics where ref_no=p_ref_no for update;
  select count(*) into v_completed from public.ikman_republish_items where ref_no=p_ref_no and status='republished';
  if v_old.revision<>p_revision or v_completed<>p_completed then raise exception 'Ad figures have changed. Refresh and try again'; end if;
  if p_published is not null and p_published<v_completed then raise exception 'Times published cannot be less than the % confirmed system republishes',v_completed; end if;
  v_prior:=p_published-v_completed;
  if (v_old.views,v_old.leads,v_old.prior_publications) is distinct from (p_views,p_leads,v_prior) then
    update public.ikman_ad_metrics set views=p_views,leads=p_leads,prior_publications=v_prior,
      revision=revision+1,updated_at=now(),updated_by=auth.uid(),updated_by_name=public.current_display_name() where ref_no=p_ref_no;
    select to_jsonb(r) into v_new from public.ikman_ad_metrics r where ref_no=p_ref_no;
    insert into public.audit_log(category,action,actor_id,actor_name,actor_kind,subject_type,subject_label,summary,details)
      values('queue','ikman_ad_figures_updated',auth.uid(),public.current_display_name(),'staff','property',p_ref_no,
        'Updated Ikman ad figures for '||p_ref_no,
        jsonb_build_object('before',to_jsonb(v_old),'after',v_new,'confirmed_system_republishes',v_completed,'total_published',p_published));
  end if;
  return (select to_jsonb(r) from public.ikman_ad_performance r where ref_no=p_ref_no);
end;$$;

-- Figures and approval either both succeed or both roll back.
create function public.review_ikman_request_with_performance(p_item_id uuid,p_approve boolean,p_note text,
  p_views bigint,p_leads bigint,p_published bigint,p_revision bigint,p_completed bigint) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ref text;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  select ref_no into v_ref from public.ikman_republish_items where id=p_item_id for update;
  if not found then raise exception 'Request not found'; end if;
  perform public.save_ikman_ad_performance(v_ref,p_views,p_leads,p_published,p_revision,p_completed);
  perform public.review_ikman_request(p_item_id,p_approve,p_note);
end;$$;

revoke all on function public.ikman_ad_performance_for_refs(text[]),public.ikman_ad_performance_page(text,text,integer),
  public.save_ikman_ad_performance(text,bigint,bigint,bigint,bigint,bigint),
  public.review_ikman_request_with_performance(uuid,boolean,text,bigint,bigint,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.ikman_ad_performance_for_refs(text[]),public.ikman_ad_performance_page(text,text,integer),
  public.save_ikman_ad_performance(text,bigint,bigint,bigint,bigint,bigint),
  public.review_ikman_request_with_performance(uuid,boolean,text,bigint,bigint,bigint,bigint,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
