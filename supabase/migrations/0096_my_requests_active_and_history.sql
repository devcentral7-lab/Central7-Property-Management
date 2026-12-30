-- Paginated, owner-only feed. No task state is changed by these read views.
begin;
create or replace function public.my_requests_page(
  p_tab text default 'all', p_status text default '', p_query text default '', p_page integer default 1
) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  v_tab text:=case when p_tab in ('all','change','ikman','history') then p_tab else 'all' end;
  v_page integer:=least(10000,greatest(1,coalesce(p_page,1)));
  v_query text:=lower(left(btrim(coalesce(p_query,'')),100));
  v_name text;
  v_result jsonb;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  v_name:=public.current_display_name();
  with owned_changes as materialized (
    select t.* from public.change_request_tasks t where t.requester_id=auth.uid()
  ), owned_ikman as materialized (
    select i.* from public.ikman_republish_items i
    where i.owner_id=auth.uid() or (i.owner_id is null and i.owner_name=v_name)
  ), base as (
    select 'change'::text category,t.id,t.ref_no,t.status,t.created_at,t.updated_at,
      t.status in ('pending','in_progress') actionable,
      concat_ws(' ',t.ref_no,t.request_action,t.request_notes,t.status_note) search_text
    from owned_changes t
    union all
    select 'ikman',i.id,i.ref_no,i.status::text,i.created_at,i.updated_at,
      i.status::text='pending_owner',concat_ws(' ',i.ref_no,i.owner_decision,i.owner_note,i.admin_review_note)
    from owned_ikman i
  ), visible as (
    select * from base where (v_tab='history' or actionable)
      and (v_tab in ('all','history') or category=v_tab)
  ), filtered as (
    select * from visible where (coalesce(p_status,'')='' or status=p_status)
      and (v_query='' or strpos(lower(search_text),v_query)>0)
  ), pagination as (
    select count(*) total,least(v_page,greatest(1,ceil(count(*)/25.0)::integer)) page from filtered
  ), paged as (
    select *,case when v_tab='history' then updated_at else created_at end sort_at from filtered
    order by sort_at desc,category,id desc
    limit 25 offset ((select page from pagination)-1)*25
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object('category',r.category,'task',
      case when r.category='change' then (
        select jsonb_build_object('id',t.id,'ref_no',t.ref_no,'request_action',t.request_action,
          'request_notes',t.request_notes,'status',t.status,'status_note',t.status_note,
          'platforms',t.platforms,'platforms_done',t.platforms_done,'started_at',t.started_at,
          'started_by_name',t.started_by_name,'updated_by_name',t.updated_by_name,
          'completed_at',t.completed_at,'created_at',t.created_at,'updated_at',t.updated_at)
        from owned_changes t where t.id=r.id
      ) else (
        select jsonb_build_object('id',i.id,'ref_no',i.ref_no,'status',i.status,
          'owner_decision',i.owner_decision,'owner_note',i.owner_note,'owner_decided_at',i.owner_decided_at,
          'admin_reviewed_at',i.admin_reviewed_at,'admin_reviewed_by_name',i.admin_reviewed_by_name,
          'admin_review_note',i.admin_review_note,'admin_completed_at',i.admin_completed_at,
          'admin_completed_by_name',i.admin_completed_by_name,'created_at',i.created_at,
          'property_type',p.property_type,'opportunity_type',p.opportunity_type,'city',p.city)
        from owned_ikman i left join public.properties p on p.id=i.property_id where i.id=r.id
      ) end) order by r.sort_at desc,r.category,r.id desc) from paged r),'[]'::jsonb),
    'total',(select total from pagination),'page',(select page from pagination),
    'counts',coalesce((select jsonb_object_agg(status,n) from (select status,count(*) n from visible group by status) c),'{}'::jsonb),
    'tabs',jsonb_build_object('all',(select count(*) from base where actionable),
      'change',(select count(*) from base where actionable and category='change'),
      'ikman',(select count(*) from base where actionable and category='ikman'),
      'history',(select count(*) from base))
  ) into v_result;
  return v_result;
end;$$;
revoke all on function public.my_requests_page(text,text,text,integer) from public,anon,authenticated;
grant execute on function public.my_requests_page(text,text,text,integer) to authenticated;
commit;
