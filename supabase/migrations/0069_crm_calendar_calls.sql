-- Calendar calls retain their planned time and have an explicit completion state.
begin;

alter table public.crm_calls
  add column status text not null default 'completed' check (status in ('scheduled','completed','cancelled')),
  add column completed_at timestamptz default now();

update public.crm_calls set completed_at = called_at;
alter table public.crm_calls add constraint crm_calls_completion_check check ((status = 'completed') = (completed_at is not null));
create index crm_calls_calendar_idx on public.crm_calls(called_at);
create index crm_appointments_calendar_idx on public.crm_appointments(scheduled_at);

create or replace function public.crm_mutate(p_action text, p_case_id uuid default null, p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
<<crm_command>>
declare
  actor public.profiles; c public.crm_cases; o public.crm_options; a public.crm_appointments; call_record public.crm_calls;
  prop public.properties; case_id uuid := p_case_id; option_id uuid; n integer; current_n integer;
  event_label text; event_note text := ''; appointment_status text; stage_value text; inquiry_status_value text;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  select * into strict actor from public.profiles where id = auth.uid() and active;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'Invalid CRM data'; end if;

  if p_action in ('create','call') and coalesce(p_data->>'call_status','completed') not in ('scheduled','completed') then raise exception 'Choose scheduled or completed for a new call'; end if;
  if p_action = 'create' then
    if nullif(btrim(p_data->>'ref_no'), '') is not null then
      select * into prop from public.properties where ref_no = upper(btrim(p_data->>'ref_no'));
      if prop.id is null then raise exception 'Property reference not found'; end if;
    end if;
    insert into public.crm_cases(customer_name, phone, initial_property_id, remarks, next_follow_up_at, created_by, created_by_name, contact_source)
    values (btrim(p_data->>'customer_name'), btrim(p_data->>'phone'), prop.id, coalesce(p_data->>'remarks',''),
      nullif(p_data->>'next_follow_up_at','')::timestamptz, actor.id, actor.display_name, nullif(btrim(p_data->>'contact_source'),'')) returning id into case_id;
    insert into public.crm_calls(case_id, notes, actor_name, called_at, direction, status, completed_at)
    values(case_id, coalesce(p_data->>'call_notes',''), actor.display_name, coalesce(nullif(p_data->>'called_at','')::timestamptz,now()),
      coalesce(p_data->>'direction','incoming'), coalesce(p_data->>'call_status','completed'),
      case when coalesce(p_data->>'call_status','completed') = 'completed' then coalesce(nullif(p_data->>'called_at','')::timestamptz,now()) else null end);
    if prop.id is not null then
      insert into public.crm_options(case_id, kind, property_id, label) values(case_id, 'internal', prop.id, prop.ref_no);
    end if;
    event_label := case when p_data->>'call_status' = 'scheduled' then 'Call scheduled' else initcap(coalesce(p_data->>'direction','incoming')) || ' call recorded' end; event_note := coalesce(p_data->>'call_notes','');
  else
    select * into c from public.crm_cases where id = case_id for update;
    if c.id is null then raise exception 'Client record not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz <> c.updated_at then
      raise exception 'This record changed. Refresh the page before saving.';
    end if;
    if c.closed_at is not null and p_action not in ('reopen','inquiry_status') then raise exception 'Reopen this record before making changes'; end if;
    case p_action
      when 'inquiry_status' then
        inquiry_status_value := p_data->>'inquiry_status';
        if inquiry_status_value is null or inquiry_status_value not in ('Active','On Hold','Closed','Lost') then
          raise exception 'Choose a valid inquiry status';
        end if;
        if inquiry_status_value in ('Closed','Lost') then
          stage_value := case when inquiry_status_value = 'Lost' then 'closed_lost' else p_data->>'stage' end;
          if stage_value is null or stage_value not in ('closed_won','closed_lost') then raise exception 'Choose a closure outcome'; end if;
          if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Add a closure summary'; end if;
          if exists(select 1 from public.crm_calls where crm_calls.case_id = crm_command.case_id and status = 'scheduled') then
            raise exception 'Complete or cancel scheduled calls before closing';
          end if;
          if exists(select 1 from public.crm_appointments where crm_appointments.case_id = crm_command.case_id and status = 'scheduled') then
            raise exception 'Complete or cancel scheduled appointments before closing';
          end if;
          update public.crm_cases set inquiry_status = inquiry_status_value, stage = stage_value,
            closure_reason = btrim(p_data->>'reason'), closed_at = coalesce(closed_at,now()), next_follow_up_at = null where id = case_id;
          event_note := p_data->>'reason';
        else
          update public.crm_cases set inquiry_status = inquiry_status_value,
            stage = case when stage in ('call','closed_won','closed_lost') then 'inquiry' else stage end,
            closed_at = null where id = case_id;
        end if;
        event_label := 'Inquiry status changed to ' || inquiry_status_value;
        p_data := p_data || jsonb_build_object('previous_inquiry_status', c.inquiry_status);
      when 'inquiry_priority' then
        if p_data->>'priority' is null or p_data->>'priority' not in ('Low','Normal','High','Urgent') then
          raise exception 'Choose a valid inquiry priority';
        end if;
        update public.crm_cases set priority = p_data->>'priority' where id = case_id;
        event_label := 'Inquiry priority changed to ' || (p_data->>'priority');
        p_data := p_data || jsonb_build_object('previous_priority', c.priority);
      when 'details' then
        update public.crm_cases set customer_name = btrim(p_data->>'customer_name'), phone = btrim(p_data->>'phone'),
          contact_source = case when p_data ? 'contact_source' then nullif(btrim(p_data->>'contact_source'),'') else contact_source end,
          remarks = coalesce(p_data->>'remarks',''), feedback = coalesce(p_data->>'feedback',''),
          next_follow_up_at = nullif(p_data->>'next_follow_up_at','')::timestamptz where id = case_id;
        event_label := 'Client details and follow-up updated';
        event_note := concat_ws(E'\n', nullif(p_data->>'remarks',''), nullif(p_data->>'feedback',''));
      when 'promote' then
        update public.crm_cases set stage = 'inquiry' where id = case_id;
        event_label := 'Moved to inquiries';
      when 'inquiry' then
        if not exists(select 1 from jsonb_each_text(p_data->'filters') e where e.key not in ('status','advanced') and nullif(e.value,'') is not null) then
          raise exception 'Enter at least one inquiry requirement, such as city, property type, or price';
        end if;
        update public.crm_cases set inquiry_description = coalesce(p_data->>'description',''), inquiry_filters = p_data->'filters',
          stage = case when stage = 'call' then 'inquiry' else stage end where id = case_id;
        -- Keep offered options and all appointment history, even if criteria later change.
        update public.crm_options set match_percent = null, match_hits = '{}' where crm_options.case_id = crm_command.case_id and kind = 'internal';
        delete from public.crm_options x where x.case_id = crm_command.case_id and x.kind = 'internal' and x.offered_at is null
          and not exists(select 1 from public.crm_appointments ap where ap.option_id = x.id)
          and x.property_id is distinct from c.initial_property_id;
        insert into public.crm_options(case_id, kind, property_id, label, match_percent, match_hits)
          select case_id, 'internal', m.property_id, m.ref_no, m.match_percent, m.match_hits from public.crm_find_matches(p_data->'filters') m
          on conflict (case_id, property_id) where kind = 'internal' do update
            set match_percent = excluded.match_percent, match_hits = excluded.match_hits;
        get diagnostics n = row_count;
        event_label := 'Inquiry saved and matches refreshed'; event_note := n || ' options matched at 80% or higher' || case when n = 100 then ' (top 100)' else '' end;
      when 'call' then
        insert into public.crm_calls(case_id, direction, called_at, notes, actor_name, status, completed_at)
        values(case_id, coalesce(p_data->>'direction','outgoing'), coalesce(nullif(p_data->>'called_at','')::timestamptz,now()),
          coalesce(p_data->>'notes',''), actor.display_name, coalesce(p_data->>'call_status','completed'),
          case when coalesce(p_data->>'call_status','completed') = 'completed' then coalesce(nullif(p_data->>'called_at','')::timestamptz,now()) else null end);
        event_label := case when p_data->>'call_status' = 'scheduled' then 'Call scheduled' else 'Follow-up call recorded' end; event_note := coalesce(p_data->>'notes','');
      when 'call_update' then
        select * into call_record from public.crm_calls where id = (p_data->>'call_id')::uuid and crm_calls.case_id = crm_command.case_id for update;
        if call_record.id is null then raise exception 'Call not found for this client'; end if;
        if call_record.status <> 'scheduled' then raise exception 'Only scheduled calls can be updated'; end if;
        if p_data->>'call_status' is null or p_data->>'call_status' not in ('completed','cancelled') then raise exception 'Choose completed or cancelled'; end if;
        update public.crm_calls set status = p_data->>'call_status', completed_at = case when p_data->>'call_status' = 'completed' then now() else null end where id = call_record.id;
        event_label := 'Call ' || (p_data->>'call_status');
        event_note := call_record.notes;
        p_data := p_data || jsonb_build_object('previous_call_status', call_record.status, 'called_at', call_record.called_at);
      when 'outside' then
        n := (p_data->>'count')::integer;
        if n is null or n < 0 or n > 100 then raise exception 'Outside option count must be between 0 and 100'; end if;
        select count(*) into current_n from public.crm_options x where x.case_id = crm_command.case_id and x.kind = 'outside';
        if n < (select count(distinct x.id) from public.crm_options x join public.crm_appointments ap on ap.option_id = x.id where x.case_id = crm_command.case_id and x.kind = 'outside') then
          raise exception 'Outside count cannot be lower than the number of outside options with appointment history';
        end if;
        if n < current_n then
          delete from public.crm_options where id in (select x.id from public.crm_options x where x.case_id = crm_command.case_id and x.kind = 'outside'
            and not exists(select 1 from public.crm_appointments ap where ap.option_id = x.id) order by x.created_at desc, x.id limit (current_n - n));
        else
          for current_n in (current_n + 1)..n loop
            insert into public.crm_options(case_id, kind, label, offered_at) values(case_id, 'outside', 'Outside option ' || current_n, now());
          end loop;
        end if;
        update public.crm_cases set outside_count = n, outside_notes = coalesce(p_data->>'notes',''),
          stage = case when n > 0 and stage in ('call','inquiry') then 'options' else stage end where id = case_id;
        event_label := 'Outside options updated'; event_note := n || ' outside option(s) offered';
      when 'option' then
        select * into o from public.crm_options where id = (p_data->>'option_id')::uuid and crm_options.case_id = crm_command.case_id;
        if o.id is null then raise exception 'Property option not found'; end if;
        if o.kind = 'outside' and not coalesce((p_data->>'offered')::boolean,false) then raise exception 'Change the outside count to remove an outside option'; end if;
        if coalesce((p_data->>'offered')::boolean, false) = false and exists(select 1 from public.crm_appointments where crm_appointments.option_id = o.id) then
          raise exception 'Options with appointment history must remain offered';
        end if;
        update public.crm_options set offered_at = case when (p_data->>'offered')::boolean then coalesce(offered_at,now()) else null end,
          label = case when kind = 'outside' then coalesce(nullif(btrim(p_data->>'label'),''),label) else label end,
          notes = coalesce(p_data->>'notes',notes) where id = o.id;
        if (p_data->>'offered')::boolean and c.stage in ('call','inquiry') then update public.crm_cases set stage = 'options' where id = case_id; end if;
        event_label := 'Property option updated'; event_note := o.label;
      when 'appointment' then
        select * into o from public.crm_options where id = (p_data->>'option_id')::uuid and crm_options.case_id = crm_command.case_id;
        if o.id is null or o.offered_at is null then raise exception 'Choose an option already offered to this client'; end if;
        appointment_status := coalesce(p_data->>'status','scheduled');
        if nullif(p_data->>'id','') is not null then
          select * into a from public.crm_appointments where id = (p_data->>'id')::uuid and crm_appointments.case_id = crm_command.case_id;
          if a.id is null or a.option_id <> o.id then raise exception 'Appointment not found for this option'; end if;
          update public.crm_appointments set scheduled_at = (p_data->>'scheduled_at')::timestamptz, status = appointment_status,
            notes = coalesce(p_data->>'notes',''), feedback = coalesce(p_data->>'feedback',''), actor_name = actor.display_name,
            completed_at = case when appointment_status = 'completed' then coalesce(completed_at,now()) else null end, updated_at = now()
            where id = a.id;
        else
          insert into public.crm_appointments(case_id, option_id, scheduled_at, status, notes, feedback, actor_name, completed_at)
          values(case_id, o.id, (p_data->>'scheduled_at')::timestamptz, appointment_status, coalesce(p_data->>'notes',''),
            coalesce(p_data->>'feedback',''), actor.display_name, case when appointment_status = 'completed' then now() else null end) returning id into a.id;
        end if;
        update public.crm_cases set stage = 'appointments' where id = case_id;
        event_label := 'Appointment ' || replace(appointment_status,'_',' '); event_note := o.label || ' · ' || coalesce(p_data->>'notes','');
        if o.kind = 'internal' then
          -- Property history is staff-visible: keep customer contact details and CRM notes private.
          insert into public.audit_log(category, action, actor_id, actor_name, actor_kind, subject_type, subject_id, subject_label, summary, details)
          values('property','crm_appointment',actor.id,actor.display_name,'staff','property',o.property_id::text,o.label,
            event_label || ' · ' || to_char((p_data->>'scheduled_at')::timestamptz at time zone 'Asia/Colombo','DD Mon YYYY HH24:MI') || ' (Sri Lanka)',
            jsonb_build_object('appointment_id',a.id,'status',appointment_status,'scheduled_at',p_data->>'scheduled_at'));
        end if;
      when 'close' then
        stage_value := p_data->>'stage';
        if stage_value not in ('closed_won','closed_lost') or stage_value is null then raise exception 'Choose a closure outcome'; end if;
        if nullif(btrim(p_data->>'reason'),'') is null then raise exception 'Add a closure summary'; end if;
        if exists(select 1 from public.crm_calls where crm_calls.case_id = crm_command.case_id and status = 'scheduled') then
            raise exception 'Complete or cancel scheduled calls before closing';
          end if;
          if exists(select 1 from public.crm_appointments where crm_appointments.case_id = crm_command.case_id and status = 'scheduled') then
          raise exception 'Complete or cancel scheduled appointments before closing';
        end if;
        update public.crm_cases set inquiry_status = 'Closed', stage = stage_value, closure_reason = btrim(p_data->>'reason'), closed_at = now(), next_follow_up_at = null where id = case_id;
        event_label := case when stage_value = 'closed_won' then 'Closed · successful' else 'Closed · unsuccessful' end; event_note := p_data->>'reason';
      when 'reopen' then
        if c.closed_at is null then raise exception 'This record is already open'; end if;
        update public.crm_cases set inquiry_status = 'Active', stage = case when inquiry_filters = '{}' then 'call' else 'inquiry' end, closed_at = null where id = case_id;
        event_label := 'Client process reopened';
      else raise exception 'Unknown CRM action';
    end case;
  end if;
  update public.crm_cases set updated_at = clock_timestamp() where id = case_id;
  insert into public.crm_events(case_id, action, note, details, actor_name)
  values(case_id, event_label, event_note, p_data - 'expected_updated_at', actor.display_name);
  return case_id;
end $$;

notify pgrst, 'reload schema';
commit;
