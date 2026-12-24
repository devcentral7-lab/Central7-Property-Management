-- The CRM can save requirements without capturing every recommendation, then add selected matches.
begin;
do $update$
declare definition text; change record;
begin
  definition := pg_get_functiondef('public.crm_mutate(text,uuid,jsonb)'::regprocedure);
  for change in select * from (values
    ($before$      when 'inquiry' then$before$,
     $after$      when 'inquiry' then
        if p_data ? 'selected_property_ids' then
          if jsonb_typeof(p_data->'selected_property_ids') is distinct from 'array' then raise exception 'Choose a valid property selection'; end if;
          if jsonb_array_length(p_data->'selected_property_ids') > 100 then raise exception 'Select at most 100 properties'; end if;
          if exists(select 1 from jsonb_array_elements(p_data->'selected_property_ids') e where jsonb_typeof(e.value)<>'string') then raise exception 'Choose valid property IDs'; end if;
          perform value::uuid from jsonb_array_elements_text(p_data->'selected_property_ids');
        end if;$after$),
    ($before$delete from public.crm_options x where x.case_id = crm_command.case_id and x.kind = 'internal' and x.offered_at is null$before$,
     $after$if p_data ? 'selected_property_ids' then
          update public.crm_options x set match_percent=m.match_percent,match_hits=m.match_hits
          from public.crm_find_matches(p_data->'filters') m
          where x.case_id=crm_command.case_id and x.kind='internal' and x.property_id=m.property_id;
        end if;
        delete from public.crm_options x where x.case_id = crm_command.case_id and x.kind = 'internal' and x.offered_at is null
          and not (p_data ? 'selected_property_ids')$after$),
    ($before$from public.crm_find_matches(p_data->'filters') m
          on conflict$before$,
     $after$from public.crm_find_matches(p_data->'filters') m
          where not (p_data ? 'selected_property_ids') or m.property_id in (
            select value::uuid from jsonb_array_elements_text(p_data->'selected_property_ids'))
          on conflict$after$),
    ($before$        get diagnostics n = row_count;$before$,
     $after$        get diagnostics n = row_count;
        if p_data ? 'selected_property_ids' and n <> (select count(distinct value::uuid) from jsonb_array_elements_text(p_data->'selected_property_ids')) then
          raise exception 'Some selected properties no longer meet the 80%% matching threshold. Refresh the matches and select again.';
        end if;$after$),
    ($before$event_label := 'Inquiry saved and matches refreshed'; event_note := n || ' options matched at 80% or higher' || case when n = 100 then ' (top 100)' else '' end;$before$,
     $after$event_label := case when p_data ? 'selected_property_ids' then case when n=0 then 'Inquiry requirements saved' else 'Selected properties added to inquiry' end else 'Inquiry saved and matches refreshed' end;
        event_note := case when p_data ? 'selected_property_ids' then n || ' selected property option(s) saved' else n || ' options matched at 80% or higher' || case when n=100 then ' (top 100)' else '' end end;$after$)
  ) patch(needle,replacement) loop
    if (length(definition)-length(replace(definition,change.needle,''))) / length(change.needle) <> 1 then
      raise exception 'Unexpected CRM inquiry implementation; selection migration not applied';
    end if;
    definition := replace(definition,change.needle,change.replacement);
  end loop;
  execute definition;
end $update$;
notify pgrst,'reload schema';
commit;
