-- Match each dashboard approval card to the corresponding Admin Approvals tab.
-- Pending work is live, independent of the historical activity range.
begin;
create or replace function public.admin_company_overview(p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'not authorized'; end if;
  select jsonb_build_object(
    'properties_added',(select count(*) from public.properties p where p.created_at>=p_from and p.created_at<p_to),
    'published_by_social',(select count(*) from public.audit_log a where a.category='queue' and a.action='publish' and a.occurred_at>=p_from and a.occurred_at<p_to),
    'republished',ev.republish,'closed',ev.closed,'dropped',ev.dropped,'lost',ev.lost,
    'publish_on_social',q.publish_open,'republish_on_social',q.republish_open,
    'drop_to_update_social',q.drop_open,'lost_to_update_social',q.lost_open,
    'data_change_on_social',q.data_change_open,'closed_on_social',q.closed_open,
    'publish_pending_approval',q.publish_pending,'republish_pending_approval',q.republish_pending,
    'ikman_pending_approval',(select count(*) from public.ikman_republish_items i where i.status='approved_by_owner'),
    'data_change_pending_approval',(select count(*) from public.property_status_events e where e.action::text='Data Change' and e.archived_at is null and e.resolved_at is null)
  ) into v
  from (
    select count(*) filter(where e.action::text='Republish') republish,
      count(*) filter(where e.action::text='Closed') closed,
      count(*) filter(where e.action::text='Drop') dropped,
      count(*) filter(where e.action::text='Lost') lost
    from public.property_status_events e where e.archived_at is null and e.occurred_at>=p_from and e.occurred_at<p_to
  ) ev, (
    select count(*) filter(where s.approved_at is not null and s.approved_action in ('Publish','New Ad Published')) publish_open,
      count(*) filter(where s.approved_at is not null and s.approved_action='Republish') republish_open,
      count(*) filter(where s.approved_at is not null and s.approved_action='Drop') drop_open,
      count(*) filter(where s.approved_at is not null and s.approved_action='Lost') lost_open,
      count(*) filter(where s.approved_at is not null and s.approved_action='Data Change') data_change_open,
      count(*) filter(where s.approved_at is not null and s.approved_action='Closed') closed_open,
      count(*) filter(where s.approved_at is null and cardinality(s.requested_platforms)>0 and s.approved_action in ('Publish','New Ad Published')) publish_pending,
      count(*) filter(where s.approved_at is null and cardinality(s.requested_platforms)>0 and s.approved_action='Republish') republish_pending
    from public.social_media_queue s where s.completed_at is null
  ) q;
  return v;
end;$$;
revoke all on function public.admin_company_overview(timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_company_overview(timestamptz,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
