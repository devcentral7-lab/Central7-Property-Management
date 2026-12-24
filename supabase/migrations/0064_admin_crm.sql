-- Additive Admin-only CRM. Existing inquiry / listing workflows are untouched.
begin;

create table public.crm_cases (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (length(btrim(customer_name)) between 1 and 200),
  phone text not null check (length(phone) between 7 and 40 and phone ~ '^[+0-9 ()-]+$'),
  initial_property_id uuid references public.properties(id),
  stage text not null default 'call' check (stage in ('call','inquiry','options','appointments','closed_won','closed_lost')),
  inquiry_description text not null default '' check (length(inquiry_description) <= 8000),
  inquiry_filters jsonb not null default '{}' check (jsonb_typeof(inquiry_filters) = 'object'),
  outside_count integer not null default 0 check (outside_count between 0 and 100),
  outside_notes text not null default '',
  remarks text not null default '',
  feedback text not null default '',
  next_follow_up_at timestamptz,
  closure_reason text not null default '',
  closed_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((stage in ('closed_won','closed_lost')) = (closed_at is not null))
);
create index crm_cases_stage_idx on public.crm_cases(stage, updated_at desc);
create index crm_cases_follow_up_idx on public.crm_cases(next_follow_up_at) where closed_at is null;
create index crm_cases_phone_idx on public.crm_cases(phone);

create table public.crm_calls (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.crm_cases(id),
  direction text not null default 'incoming' check (direction in ('incoming','outgoing')),
  called_at timestamptz not null default now(),
  notes text not null default '',
  actor_name text not null
);
create index crm_calls_case_idx on public.crm_calls(case_id, called_at desc);

create table public.crm_options (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.crm_cases(id),
  kind text not null check (kind in ('internal','outside')),
  property_id uuid references public.properties(id),
  label text not null,
  notes text not null default '',
  match_percent integer check (match_percent between 80 and 100),
  match_hits text[] not null default '{}',
  offered_at timestamptz,
  created_at timestamptz not null default now(),
  unique(id, case_id),
  check ((kind = 'internal') = (property_id is not null))
);
create unique index crm_options_property_idx on public.crm_options(case_id, property_id) where kind = 'internal';
create index crm_options_case_idx on public.crm_options(case_id);

create table public.crm_appointments (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.crm_cases(id),
  option_id uuid not null,
  scheduled_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','completed','cancelled','no_show')),
  notes text not null default '',
  feedback text not null default '',
  completed_at timestamptz,
  actor_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (option_id, case_id) references public.crm_options(id, case_id)
);
create index crm_appointments_case_idx on public.crm_appointments(case_id, scheduled_at desc);

create table public.crm_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.crm_cases(id),
  action text not null,
  note text not null default '',
  details jsonb not null default '{}',
  actor_name text not null,
  occurred_at timestamptz not null default now()
);
create index crm_events_case_idx on public.crm_events(case_id, occurred_at desc);

-- Only RPCs write: every change is authorized, transactional, and has a timeline entry.
do $$ declare t text; begin
  foreach t in array array['crm_cases','crm_calls','crm_options','crm_appointments','crm_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy crm_admin_read on public.%I for select to authenticated using (public.is_admin())', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Rank inside PostgreSQL: never download the properties table into the application.
-- The same Search editor supplies these filters; only criteria actually entered count.
create function public.crm_match_score(p jsonb, f jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  rule jsonb; wanted text; actual text; ok boolean; weight numeric;
  total numeric := 0; hits numeric := 0; labels jsonb := '[]';
  low_value numeric; high_value numeric; actual_value numeric;
begin
  for rule in select value from jsonb_array_elements('[
    {"key":"property_type","column":"property_type","weight":3,"mode":"exact","label":"Property type"},
    {"key":"property_subtype","column":"property_subtype","weight":1.5,"mode":"exact","label":"Subtype"},
    {"key":"opportunity_type","column":"opportunity_type","weight":2.5,"mode":"exact","label":"Opportunity"},
    {"key":"city","column":"city","weight":3,"mode":"city","label":"City"},
    {"key":"complex","column":"apartment_complex_id","weight":3,"mode":"list","label":"Complex"},
    {"key":"added_by","column":"created_by_name","weight":1,"mode":"list","label":"Added by"},
    {"key":"furnished","column":"furnished","weight":1.5,"mode":"exact","label":"Furnished"},
    {"key":"currency","column":"currency","weight":1,"mode":"exact","label":"Currency"},
    {"key":"contact_type","column":"contact_type","weight":1,"mode":"exact","label":"Contact type"},
    {"key":"contact","column":"contact_name","weight":1,"mode":"text","label":"Contact"},
    {"key":"view","column":"view","weight":1.2,"mode":"text","label":"View"},
    {"key":"do_not_publish","column":"do_not_publish","weight":1,"mode":"exact","label":"Visibility"}
  ]') loop
    wanted := nullif(btrim(f->>(rule->>'key')), '');
    if wanted is null then continue; end if;
    actual := p->>(rule->>'column'); weight := (rule->>'weight')::numeric;
    if rule->>'mode' = 'city' then
      select exists(select 1 from unnest(string_to_array(wanted, ',')) x where
        regexp_replace(regexp_replace(lower(actual), '\m0+([0-9])', '\1', 'g'), '[^a-z0-9]', '', 'g')
        = regexp_replace(regexp_replace(lower(btrim(x)), '\m0+([0-9])', '\1', 'g'), '[^a-z0-9]', '', 'g')) into ok;
    elsif rule->>'mode' = 'list' then
      select exists(select 1 from unnest(string_to_array(wanted, ',')) x where lower(actual) = lower(btrim(x))) into ok;
    elsif rule->>'mode' = 'text' then ok := position(lower(wanted) in lower(actual)) > 0;
    else ok := lower(actual) = lower(wanted);
    end if;
    total := total + weight;
    if coalesce(ok, false) then hits := hits + weight; labels := labels || jsonb_build_array(rule->>'label'); end if;
  end loop;
  for rule in select value from jsonb_array_elements('[
    {"column":"bedrooms","min":"bedrooms_min","max":"bedrooms_max","weight":2,"label":"Beds"},
    {"column":"bathrooms","min":"bathrooms_min","max":"bathrooms_max","weight":2,"label":"Baths"},
    {"column":"land_size_perch","min":"land_min","max":"land_max","weight":2,"label":"Land"},
    {"column":"floor_area_sqft","min":"floor_min","max":"floor_max","weight":2,"label":"Floor area"},
    {"column":"price_total","min":"price_min","max":"price_max","weight":2.5,"label":"Price"},
    {"column":"budget","min":"budget_min","max":"budget_max","weight":1.5,"label":"Budget"},
    {"column":"parking_spaces","min":"parking_min","weight":1,"label":"Parking"}
  ]') loop
    low_value := nullif(f->>(rule->>'min'), '')::numeric;
    high_value := nullif(f->>(rule->>'max'), '')::numeric;
    if low_value is null and high_value is null then continue; end if;
    actual_value := (p->>(rule->>'column'))::numeric; weight := (rule->>'weight')::numeric;
    ok := actual_value is not null and (low_value is null or actual_value >= low_value) and (high_value is null or actual_value <= high_value);
    total := total + weight;
    if ok then hits := hits + weight; labels := labels || jsonb_build_array(rule->>'label'); end if;
  end loop;
  if nullif(f->>'q','') is not null then
    total := total + 1.5;
    if exists(select 1 from unnest(array['ref_no','contact_name','address','city','contact_phone_1','comments','internal_comments']) k
      where position(lower(f->>'q') in lower(p->>k)) > 0) then
      hits := hits + 1.5; labels := labels || '["Keyword"]';
    end if;
  end if;
  if nullif(f->>'refs','') is not null then
    total := total + 3;
    if p->>'ref_no' = any(string_to_array(f->>'refs', ',')) then
      hits := hits + 3; labels := labels || '["Reference"]';
    end if;
  end if;
  if nullif(f->>'phone','') is not null then
    total := total + 1;
    if position(f->>'phone' in p->>'contact_phone_1') > 0 or position(f->>'phone' in p->>'contact_phone_2') > 0 then
      hits := hits + 1; labels := labels || '["Phone"]';
    end if;
  end if;
  if nullif(f->>'social','') is not null then
    total := total + 1;
    if (f->>'social' = 'pending' and p->>'social_pending' is not null)
      or p->>'social_pending' = f->>'social' or p->>'social_state' = f->>'social' then
      hits := hits + 1; labels := labels || '["Social media"]';
    end if;
  end if;
  return jsonb_build_object('percent', case when total = 0 then 0 else round(100 * hits / total) end, 'hits', labels);
end $$;

create function public.crm_find_matches(p_filters jsonb)
returns table(property_id uuid, ref_no text, property_type text, city text, currency text, price_total numeric, match_percent integer, match_hits text[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  if jsonb_typeof(p_filters) <> 'object' then raise exception 'Invalid inquiry filters'; end if;
  return query
    select p.id, p.ref_no, p.property_type::text, p.city, p.currency::text, p.price_total,
      (s.score->>'percent')::integer, array(select jsonb_array_elements_text(s.score->'hits'))
    from public.properties p
    cross join lateral (select public.crm_match_score(to_jsonb(p), p_filters) score) s
    where (coalesce(p_filters->>'status', 'Active') = '' or p.status::text = coalesce(p_filters->>'status', 'Active'))
      -- Different currencies / opportunities are never interchangeable options.
      and (coalesce(p_filters->>'currency','') = '' or p.currency::text = p_filters->>'currency')
      and (coalesce(p_filters->>'opportunity_type','') = '' or p.opportunity_type::text = p_filters->>'opportunity_type')
      and (coalesce(p_filters->>'refs','') = '' or p.ref_no = any(string_to_array(p_filters->>'refs', ',')))
      and (s.score->>'percent')::integer >= 80
    order by (s.score->>'percent')::integer desc, p.created_at desc, p.id
    limit 100;
end $$;

-- One atomic command entry point. No service key is needed for CRM writes.
create function public.crm_mutate(p_action text, p_case_id uuid default null, p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
<<crm_command>>
declare
  actor public.profiles; c public.crm_cases; o public.crm_options; a public.crm_appointments;
  prop public.properties; case_id uuid := p_case_id; option_id uuid; n integer; current_n integer;
  event_label text; event_note text := ''; appointment_status text; stage_value text;
begin
  if not public.is_admin() then raise exception 'Only Admin can access CRM'; end if;
  select * into strict actor from public.profiles where id = auth.uid() and active;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'Invalid CRM data'; end if;

  if p_action = 'create' then
    if nullif(btrim(p_data->>'ref_no'), '') is not null then
      select * into prop from public.properties where ref_no = upper(btrim(p_data->>'ref_no'));
      if prop.id is null then raise exception 'Property reference not found'; end if;
    end if;
    insert into public.crm_cases(customer_name, phone, initial_property_id, remarks, next_follow_up_at, created_by, created_by_name)
    values (btrim(p_data->>'customer_name'), btrim(p_data->>'phone'), prop.id, coalesce(p_data->>'remarks',''),
      nullif(p_data->>'next_follow_up_at','')::timestamptz, actor.id, actor.display_name) returning id into case_id;
    insert into public.crm_calls(case_id, notes, actor_name, called_at)
    values(case_id, coalesce(p_data->>'call_notes',''), actor.display_name, coalesce(nullif(p_data->>'called_at','')::timestamptz,now()));
    if prop.id is not null then
      insert into public.crm_options(case_id, kind, property_id, label) values(case_id, 'internal', prop.id, prop.ref_no);
    end if;
    event_label := 'Incoming call recorded'; event_note := coalesce(p_data->>'call_notes','');
  else
    select * into c from public.crm_cases where id = case_id for update;
    if c.id is null then raise exception 'Client record not found'; end if;
    if nullif(p_data->>'expected_updated_at','') is not null and (p_data->>'expected_updated_at')::timestamptz <> c.updated_at then
      raise exception 'This record changed. Refresh the page before saving.';
    end if;
    if c.closed_at is not null and p_action <> 'reopen' then raise exception 'Reopen this record before making changes'; end if;
    case p_action
      when 'details' then
        update public.crm_cases set customer_name = btrim(p_data->>'customer_name'), phone = btrim(p_data->>'phone'),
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
        insert into public.crm_calls(case_id, direction, called_at, notes, actor_name)
        values(case_id, coalesce(p_data->>'direction','outgoing'), coalesce(nullif(p_data->>'called_at','')::timestamptz,now()),
          coalesce(p_data->>'notes',''), actor.display_name);
        event_label := 'Follow-up call recorded'; event_note := coalesce(p_data->>'notes','');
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
        if exists(select 1 from public.crm_appointments where crm_appointments.case_id = crm_command.case_id and status = 'scheduled') then
          raise exception 'Complete or cancel scheduled appointments before closing';
        end if;
        update public.crm_cases set stage = stage_value, closure_reason = btrim(p_data->>'reason'), closed_at = now(), next_follow_up_at = null where id = case_id;
        event_label := case when stage_value = 'closed_won' then 'Closed · successful' else 'Closed · unsuccessful' end; event_note := p_data->>'reason';
      when 'reopen' then
        if c.closed_at is null then raise exception 'This record is already open'; end if;
        update public.crm_cases set stage = case when inquiry_filters = '{}' then 'call' else 'inquiry' end, closed_at = null where id = case_id;
        event_label := 'Client process reopened';
      else raise exception 'Unknown CRM action';
    end case;
  end if;
  update public.crm_cases set updated_at = clock_timestamp() where id = case_id;
  insert into public.crm_events(case_id, action, note, details, actor_name)
  values(case_id, event_label, event_note, p_data - 'expected_updated_at', actor.display_name);
  return case_id;
end $$;

-- Supabase can grant EXECUTE to anon/authenticated through default privileges.
-- Remove those explicit defaults as well as PostgreSQL's PUBLIC grant.
revoke all on function public.crm_match_score(jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.crm_find_matches(jsonb) from public, anon, authenticated;
revoke all on function public.crm_mutate(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.crm_find_matches(jsonb) to authenticated;
grant execute on function public.crm_mutate(text,uuid,jsonb) to authenticated;
commit;
