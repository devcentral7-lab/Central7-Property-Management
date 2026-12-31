-- Return live pending tab totals in the existing paginated queue RPC.
-- Counts cover all pending work, independent of tab, search and history filters.
begin;
create or replace function public.social_queue_page(
  p_tab text default 'all',p_query text default '',p_page integer default 1,
  p_from date default null,p_to date default null,p_kind text default ''
) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  v_tab text:=case when p_tab in ('all','new','republish','data-change','drop','lost','closed','ikman','history') then p_tab else 'all' end;
  v_page integer:=least(10000,greatest(1,coalesce(p_page,1)));
  v_query text:=lower(left(btrim(coalesce(p_query,'')),100));
  v_result jsonb;
begin
  if not (public.is_staff() or public.is_social_media_manager()) or not public.can_access_social_media_queue() then raise exception 'Not authorized to view the social media queue'; end if;
  if v_tab='history' and p_from is not null and p_to is not null and p_from>p_to then raise exception 'Date from must be before date to'; end if;
  with pending as (
    select 'social'::text source,q.id,q.ref_no,public.social_queue_task_category(q.approved_action) category,q.approved_at work_at,
      concat_ws(' ',q.ref_no,q.approved_action,q.comment,q.approved_by) search_text
    from public.social_media_queue q where q.approved_at is not null and q.completed_at is null
    union all
    select 'ikman',i.id,i.ref_no,'ikman',coalesce(i.admin_reviewed_at,i.created_at),concat_ws(' ',i.ref_no,i.owner_note,i.admin_review_note,i.admin_reviewed_by_name)
    from public.ikman_republish_items i where i.status::text='approved_by_admin'
  ), pending_counts as (
    select jsonb_build_object(
      'all',count(*),
      'new',count(*) filter(where category='new'),
      'republish',count(*) filter(where category='republish'),
      'data-change',count(*) filter(where category='data-change'),
      'drop',count(*) filter(where category='drop'),
      'lost',count(*) filter(where category='lost'),
      'closed',count(*) filter(where category='closed'),
      'ikman',count(*) filter(where category='ikman')
    ) counts from pending
  ), history as (
    select h.source_kind source,h.id,h.ref_no,case when h.source_kind='ikman' then 'ikman' else public.social_queue_task_category(h.action) end category,
      h.completed_at work_at,concat_ws(' ',h.ref_no,h.action,h.comment,h.owner_note,h.approved_by,h.completed_by) search_text
    from public.social_queue_completed_tasks h where h.reopened_at is null and v_tab='history'
  ), visible as (
    select * from pending where v_tab='all' or category=v_tab
    union all select * from history
  ), filtered as materialized (
    select * from visible where (v_query='' or strpos(lower(search_text),v_query)>0)
      and (v_tab<>'history' or (
        (coalesce(p_kind,'')='' or category=p_kind)
        and (p_from is null or work_at>=p_from::timestamp at time zone 'Asia/Colombo')
        and (p_to is null or work_at<(p_to+1)::timestamp at time zone 'Asia/Colombo')))
  ), pagination as (
    select count(*) total,least(v_page,greatest(1,ceil(count(*)/25.0)::integer)) page from filtered
  ), paged as (
    select * from filtered order by work_at desc,source,id desc limit 25 offset ((select page from pagination)-1)*25
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(
      case when v_tab='history' then (
        select jsonb_build_object('id',h.id,'source_id',h.source_id,'source',h.source_kind,'ref_no',h.ref_no,'category',r.category,
          'action',h.action,'approved_by',h.approved_by,'approved_at',h.approved_at,'completed_by',h.completed_by,'completed_at',h.completed_at,
          'platforms',h.platforms,'platform_dates',h.platform_dates,'comment',h.comment,'owner_note',h.owner_note,'property',h.property_summary)
        from public.social_queue_completed_tasks h where h.id=r.id
      ) when r.source='social' then (
        select jsonb_build_object('id',q.id,'source_id',q.id,'source','social','ref_no',q.ref_no,'category',r.category,
          'action',q.approved_action,'approved_by',q.approved_by,'approved_at',q.approved_at,'completed_by',null,'completed_at',null,
          'platforms',q.requested_platforms,'platform_dates',q.platform_dates,'comment',q.comment,'owner_note',null,'property',public.social_queue_property_summary(q.property_id,q.ref_no))
        from public.social_media_queue q where q.id=r.id
      ) else (
        select jsonb_build_object('id',i.id,'source_id',i.id,'source','ikman','ref_no',i.ref_no,'category','ikman',
          'action','Ikman Republish','approved_by',i.admin_reviewed_by_name,'approved_at',i.admin_reviewed_at,'completed_by',null,'completed_at',null,
          'platforms',array['Ikman'],'platform_dates','{}'::jsonb,'comment',i.admin_review_note,'owner_note',i.owner_note,'property',public.social_queue_property_summary(i.property_id,i.ref_no))
        from public.ikman_republish_items i where i.id=r.id
      ) end order by r.work_at desc,r.source,r.id desc) from paged r),'[]'::jsonb),
    'total',(select total from pagination),'page',(select page from pagination),
    'pending_counts',(select counts from pending_counts),
    'report',case when v_tab='history' then jsonb_build_object(
      'total',(select total from pagination),
      'social',(select count(*) from filtered where source='social'),'ikman',(select count(*) from filtered where source='ikman'),
      'by_type',coalesce((select jsonb_agg(to_jsonb(t) order by t.count desc,t.category) from (select category,count(*) count from filtered group by category) t),'[]'::jsonb),
      'by_member',coalesce((select jsonb_agg(to_jsonb(t) order by t.count desc,t.name) from (
        select coalesce(nullif(btrim(h.completed_by),''),'Not recorded') name,count(*) count
        from filtered f join public.social_queue_completed_tasks h on h.id=f.id group by 1) t),'[]'::jsonb)
    ) else null end
  ) into v_result;
  return v_result;
end;$$;
revoke all on function public.social_queue_page(text,text,integer,date,date,text) from public,anon,authenticated;
grant execute on function public.social_queue_page(text,text,integer,date,date,text) to authenticated;
notify pgrst,'reload schema';
commit;
