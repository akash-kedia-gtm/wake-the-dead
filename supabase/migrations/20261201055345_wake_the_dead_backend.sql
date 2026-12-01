create extension if not exists pgmq;
create extension if not exists supabase_vault with schema vault;

create schema wtd;
select pgmq.create('wtd_signals');

-- Fixture storage. These paths are the future private GitHub file layout.
create table wtd.files (
  path text primary key,
  body jsonb not null,
  updated_at timestamptz not null default now()
);

create table wtd.monitored_companies (
  id text primary key,
  name text not null,
  domain text not null,
  crm_path text not null references wtd.files(path),
  active boolean not null default true
);

create table wtd.schedules (
  task text primary key,
  next_run_on date not null
);

insert into wtd.schedules values ('crm', current_date), ('signals', current_date);

create table wtd.settings (
  singleton boolean primary key default true check (singleton),
  token_hash bytea not null,
  project_url text
);

do $$
declare token text := replace(gen_random_uuid()::text, '-', '') ||
                      replace(gen_random_uuid()::text, '-', '');
begin
  perform vault.create_secret(token, 'wtd_trigger_token', 'Wake the Dead backend invocation token');
  insert into wtd.settings(token_hash) values (sha256(convert_to(token, 'UTF8')));
end;
$$;

create table wtd.signal_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'collecting'
    check (status in ('collecting', 'rendering', 'published', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table wtd.signal_checks (
  run_id uuid references wtd.signal_runs(id),
  company_id text references wtd.monitored_companies(id),
  crm_path text not null references wtd.files(path),
  status text not null default 'pending' check (status in ('pending', 'saved', 'failed')),
  primary key (run_id, company_id)
);

revoke all on schema wtd from public, anon, authenticated;
grant usage on schema wtd, pgmq to service_role;
grant select, insert, update on all tables in schema wtd to service_role;
grant select, insert, update, delete on pgmq.q_wtd_signals, pgmq.a_wtd_signals to service_role;
grant usage, select on all sequences in schema pgmq to service_role;

-- The Edge Function uses a server-only Supabase key plus the dedicated trigger token.
-- Invoker rights keep this inaccessible to the publishable key.
create function public.wtd_backend(p_token text, p_action text, p_data jsonb default '{}')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  previous_path text;
  file_path text;
  signal_run uuid;
  message_id bigint;
  company text;
  changed integer := 0;
  total integer;
  force_run boolean := coalesce((p_data->>'force')::boolean, false);
  today date := (now() at time zone 'UTC')::date;
begin
  if p_token is null or not exists (
    select 1 from wtd.settings where token_hash = sha256(convert_to(p_token, 'UTF8'))
  ) then
    raise insufficient_privilege using message = 'Invalid backend token';
  end if;

  case p_action
  when 'import' then
    perform pg_advisory_xact_lock(670102001);
    if not force_run and exists (
      select 1 from wtd.schedules where task = 'crm' and next_run_on > today
    ) then
      return jsonb_build_object('status', 'not_due');
    end if;

    for item in select value from jsonb_array_elements(p_data->'companies')
    loop
      company := item->>'id';
      select crm_path into previous_path from wtd.monitored_companies where id = company;
      if previous_path is null or (select body from wtd.files where path = previous_path) is distinct from item then
        file_path := 'raw/crm/' || company || '/' || gen_random_uuid() || '.json';
        insert into wtd.files(path, body) values (file_path, item);
        changed := changed + 1;
      else
        file_path := previous_path;
      end if;
      insert into wtd.monitored_companies(id, name, domain, crm_path)
      values (company, item->>'name', item->>'domain', file_path)
      on conflict (id) do update set
        name = excluded.name, domain = excluded.domain, crm_path = excluded.crm_path, active = true;
    end loop;

    update wtd.monitored_companies set active = false
    where active and not exists (
      select 1 from jsonb_array_elements(p_data->'companies') as imported
      where imported->>'id' = monitored_companies.id
    );
    insert into wtd.files(path, body) values ('company-brain.md', p_data->'brain')
    on conflict (path) do update set body = excluded.body, updated_at = now()
    where files.body is distinct from excluded.body;
    update wtd.schedules set next_run_on = today + 14
    where task = 'crm' and next_run_on <= today;
    return jsonb_build_object('status', 'imported', 'changed', changed,
      'companies', jsonb_array_length(p_data->'companies'));

  when 'start' then
    perform pg_advisory_xact_lock(670102002);
    if not force_run and exists (
      select 1 from wtd.schedules where task = 'signals' and next_run_on > today
    ) then
      return jsonb_build_object('status', 'not_due');
    end if;
    if exists (select 1 from wtd.signal_runs where status in ('collecting', 'rendering')) then
      return jsonb_build_object('status', 'already_running');
    end if;
    if not exists (select 1 from wtd.monitored_companies) then
      return jsonb_build_object('status', 'waiting_for_crm');
    end if;

    insert into wtd.signal_runs default values returning id into signal_run;
    insert into wtd.signal_checks(run_id, company_id, crm_path)
    select signal_run, id, crm_path from wtd.monitored_companies where active;
    get diagnostics total = row_count;
    perform pgmq.send('wtd_signals', jsonb_build_object(
      'kind', 'collect', 'runId', signal_run, 'companyId', company_id, 'crmPath', crm_path
    )) from wtd.signal_checks where run_id = signal_run;
    if total = 0 then
      update wtd.signal_runs set status = 'rendering' where id = signal_run;
      perform pgmq.send('wtd_signals', jsonb_build_object('kind', 'publish', 'runId', signal_run));
    end if;
    update wtd.schedules set next_run_on = today + 7
    where task = 'signals' and next_run_on <= today;
    return jsonb_build_object('status', 'queued', 'runId', signal_run, 'queued', total);

  when 'read_jobs' then
    return (select coalesce(jsonb_agg(to_jsonb(job)), '[]')
      from pgmq.read('wtd_signals', 90, 5) job);

  when 'finish_check' then
    signal_run := (p_data->>'runId')::uuid;
    message_id := (p_data->>'messageId')::bigint;
    company := p_data->>'companyId';
    -- Serialize completion inside a run so only its last check queues publishing.
    perform 1 from wtd.signal_runs where id = signal_run for update;
    update wtd.signal_checks set status = p_data->>'status'
    where run_id = signal_run and company_id = company and status = 'pending';
    if found then
      file_path := 'raw/signals/' || company || '/' || signal_run || '.json';
      insert into wtd.files(path, body) values (file_path, p_data->'evidence');
    end if;
    if not exists (
      select 1 from wtd.signal_checks where run_id = signal_run and status = 'pending'
    ) then
      update wtd.signal_runs set status = 'rendering' where id = signal_run and status = 'collecting';
      if found then
        perform pgmq.send('wtd_signals', jsonb_build_object('kind', 'publish', 'runId', signal_run));
      end if;
    end if;
    perform pgmq.archive('wtd_signals', message_id);
    return jsonb_build_object('status', 'recorded');

  when 'render_input' then
    signal_run := (p_data->>'runId')::uuid;
    return jsonb_build_object(
      'brain', (select body from wtd.files where path = 'company-brain.md'),
      'accounts', (select coalesce(jsonb_agg(jsonb_build_object(
        'crmPath', crm.path, 'crm', crm.body, 'signalPath', evidence.path, 'signals', evidence.body
      ) order by c.company_id), '[]')
      from wtd.signal_checks c
      join wtd.files crm on crm.path = c.crm_path
      join wtd.files evidence on evidence.path = 'raw/signals/' || c.company_id || '/' || c.run_id || '.json'
      where c.run_id = signal_run)
    );

  when 'publish' then
    signal_run := (p_data->>'runId')::uuid;
    update wtd.signal_runs set status = 'published', finished_at = now()
    where id = signal_run and status = 'rendering';
    if found then
      insert into wtd.files(path, body)
      select entry.key, entry.value from jsonb_each(p_data->'files') entry
      on conflict (path) do update set body = excluded.body, updated_at = now();
    end if;
    perform pgmq.archive('wtd_signals', (p_data->>'messageId')::bigint);
    return jsonb_build_object('status', 'published');

  when 'fail_publish' then
    update wtd.signal_runs set status = 'failed', finished_at = now()
    where id = (p_data->>'runId')::uuid and status = 'rendering';
    perform pgmq.archive('wtd_signals', (p_data->>'messageId')::bigint);
    return jsonb_build_object('status', 'failed');

  when 'read_file' then
    return (select body from wtd.files where path = p_data->>'path');
  else
    raise invalid_parameter_value using message = 'Unknown backend action';
  end case;
end;
$$;

revoke all on function public.wtd_backend(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.wtd_backend(text, text, jsonb) to service_role;
