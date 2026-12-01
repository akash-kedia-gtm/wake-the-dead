-- Preserve the user-renamed raw table and the original source snapshots.
do $$
begin
  if to_regclass('wtd.raw') is null then
    alter table wtd.files rename to raw;
  end if;
end;
$$;

create table wtd.wiki (
  path text primary key check (path like 'wiki/%'),
  body jsonb not null,
  updated_at timestamptz not null default now()
);

create table wtd.wiki_gaps (
  id uuid primary key default gen_random_uuid(),
  question_key text not null,
  report jsonb not null,
  created_at timestamptz not null default now(),
  verification jsonb
);

create index on wtd.wiki_gaps (question_key, created_at desc) where verification is not null;
alter table wtd.wiki enable row level security;
alter table wtd.wiki_gaps enable row level security;
revoke all on wtd.wiki, wtd.wiki_gaps from public, anon, authenticated;
grant select, insert, update on wtd.wiki, wtd.wiki_gaps to service_role;

alter table wtd.signal_runs add column mode text not null default 'signals' check (mode in ('signals', 'crm_only'));
alter table wtd.signal_checks drop constraint signal_checks_status_check,
  add constraint signal_checks_status_check check (status in ('pending', 'saved', 'failed', 'skipped'));

create function wtd.refresh_gaps_file()
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into wtd.wiki(path, body)
  select 'wiki/gaps.md', jsonb_build_object(
    'markdown', '# Wiki gaps' || E'\n\n' ||
      coalesce(string_agg(
        '## ' || id || E'\n\n' ||
        case when verification is null then 'Open' else 'Resolved' end || ' · ' ||
        to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' || E'\n\n' ||
        '> Question — ' || regexp_replace(report->>'question', '[[:space:]]+', ' ', 'g') || E'\n\n' ||
        '> Reported answer — ' || regexp_replace(report->>'answer', '[[:space:]]+', ' ', 'g') ||
        coalesce(E'\n\n> Expected answer — ' || regexp_replace(report->>'expectedAnswer', '[[:space:]]+', ' ', 'g'), '') ||
        coalesce(E'\n\n> Feedback — ' || regexp_replace(report->>'note', '[[:space:]]+', ' ', 'g'), '') ||
        case when report->'sources' <> '[]'::jsonb then E'\n\nReported sources — ' || (report->'sources')::text else '' end ||
        coalesce(E'\n\nVerified answer — ' || regexp_replace(verification->>'answer', '[[:space:]]+', ' ', 'g') ||
          E'\n\nEvidence — ' || (verification->'sources')::text ||
          E'\n\nVerified in [run history](/wiki/threads/run-history.md#run-' || (verification->>'runId') || ')', ''),
        E'\n\n' order by created_at, id
      ), 'No incorrect answers have been reported.'),
    'open', count(*) filter (where verification is null),
    'resolved', count(*) filter (where verification is not null)
  )
  from wtd.wiki_gaps
  on conflict (path) do update set body = excluded.body, updated_at = now();
$$;

revoke all on function wtd.refresh_gaps_file() from public, anon, authenticated;
grant execute on function wtd.refresh_gaps_file() to service_role;
select wtd.refresh_gaps_file();

create function wtd.append_wiki_history(section text)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into wtd.wiki(path, body) values ('wiki/threads/run-history.md',
    jsonb_build_object('markdown', '# Wiki run history' || E'\n\n' || section))
  on conflict (path) do update set
    body = jsonb_build_object('markdown', (wiki.body->>'markdown') || E'\n\n' || section),
    updated_at = now();
$$;

revoke all on function wtd.append_wiki_history(text) from public, anon, authenticated;
grant execute on function wtd.append_wiki_history(text) to service_role;

create or replace function public.wtd_backend(p_token text, p_action text, p_data jsonb default '{}')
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
  gap_id uuid;
  crm_only boolean := coalesce((p_data->>'crmOnly')::boolean, false);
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
      if previous_path is null or (select body from wtd.raw where path = previous_path) is distinct from item then
        file_path := 'raw/crm/' || company || '/' || gen_random_uuid() || '.json';
        insert into wtd.raw(path, body) values (file_path, item);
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
    insert into wtd.raw(path, body) values ('company-brain.md', p_data->'brain')
    on conflict (path) do update set body = excluded.body, updated_at = now()
    where raw.body is distinct from excluded.body;
    update wtd.schedules set next_run_on = today + 14
    where task = 'crm' and next_run_on <= today;
    return jsonb_build_object('status', 'imported', 'changed', changed,
      'companies', jsonb_array_length(p_data->'companies'));

  when 'start' then
    perform pg_advisory_xact_lock(670102002);
    if not crm_only and not force_run and exists (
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

    insert into wtd.signal_runs(mode) values (case when crm_only then 'crm_only' else 'signals' end)
    returning id into signal_run;

    insert into wtd.signal_checks(run_id, company_id, crm_path, status)
    select signal_run, id, crm_path, case when crm_only then 'skipped' else 'pending' end
    from wtd.monitored_companies where active;
    get diagnostics total = row_count;
    if crm_only or total = 0 then
      update wtd.signal_runs set status = 'rendering' where id = signal_run;
      perform pgmq.send('wtd_signals', jsonb_build_object('kind', 'publish', 'runId', signal_run));
    else
      perform pgmq.send('wtd_signals', jsonb_build_object(
        'kind', 'collect', 'runId', signal_run, 'companyId', company_id, 'crmPath', crm_path
      )) from wtd.signal_checks where run_id = signal_run;
    end if;
    if not crm_only then
      update wtd.schedules set next_run_on = today + 7
      where task = 'signals' and next_run_on <= today;
    end if;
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
      insert into wtd.raw(path, body) values (file_path, p_data->'evidence');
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
    return (select jsonb_build_object(
      'run', jsonb_build_object('id', run.id, 'mode', run.mode, 'startedAt', run.started_at),
      'previous', (select body from wtd.wiki where path = 'wiki/index.md'),
      'brain', (select body from wtd.raw where path = 'company-brain.md'),
      'gaps', (select coalesce(jsonb_agg(report || jsonb_build_object('id', id) order by created_at, id), '[]')
        from wtd.wiki_gaps where verification is null),
      'accounts', (select coalesce(jsonb_agg(jsonb_build_object(
        'crmPath', crm.path, 'crm', crm.body, 'signalPath', evidence.path, 'signals', evidence.body
      ) order by c.company_id), '[]')
      from wtd.signal_checks c
      join wtd.raw crm on crm.path = c.crm_path
      left join lateral (
        select raw.path, raw.body
        from wtd.signal_checks checked
        join wtd.signal_runs checked_run on checked_run.id = checked.run_id
        join wtd.raw raw on raw.path = 'raw/signals/' || checked.company_id || '/' || checked.run_id || '.json'
        where checked.company_id = c.company_id and (
          (run.mode = 'signals' and checked.run_id = run.id) or
          (run.mode = 'crm_only' and checked_run.mode = 'signals' and checked_run.status = 'published')
        )
        order by checked_run.started_at desc, checked_run.id desc
        limit 1
      ) evidence on true
      where c.run_id = signal_run)
    ) from wtd.signal_runs run where run.id = signal_run and run.status = 'rendering');

  when 'publish' then
    signal_run := (p_data->>'runId')::uuid;
    update wtd.signal_runs set status = 'published', finished_at = now()
    where id = signal_run and status = 'rendering';
    if found then
      if p_data->>'history' is null or p_data->'files'->'wiki/index.md' is null then
        raise invalid_parameter_value using message = 'Missing wiki index or run history';
      end if;
      insert into wtd.wiki(path, body)
      select entry.key, entry.value from jsonb_each(p_data->'files') entry
      on conflict (path) do update set body = excluded.body, updated_at = now();

      perform wtd.append_wiki_history(p_data->>'history');

      perform pg_advisory_xact_lock(670102003);
      update wtd.wiki_gaps g set verification = verified.value - 'id'
      from jsonb_array_elements(coalesce(p_data->'verified', '[]')) as verified(value)
      where g.id = (verified.value->>'id')::uuid and g.verification is null;
      perform wtd.refresh_gaps_file();
    end if;
    perform pgmq.archive('wtd_signals', (p_data->>'messageId')::bigint);
    return jsonb_build_object('status', 'published');

  when 'record_gap' then
    perform pg_advisory_xact_lock(670102003);
    insert into wtd.wiki_gaps(question_key, report)
    values (lower(trim(regexp_replace(p_data->>'question', '[[:space:]]+', ' ', 'g'))), p_data)
    returning id into gap_id;
    perform wtd.refresh_gaps_file();
    return jsonb_build_object('id', gap_id, 'status', 'open', 'path', 'wiki/gaps.md');

  when 'read_verified_route' then
    return (select report->'route' from wtd.wiki_gaps
      where question_key = lower(trim(regexp_replace(p_data->>'question', '[[:space:]]+', ' ', 'g')))
        and report->'route' is not null and verification is not null
        and (select body->>'runId' from wtd.wiki where path = 'wiki/index.md') = p_data->>'runId'
      order by created_at desc, id desc limit 1);

  when 'fail_publish' then
    update wtd.signal_runs set status = 'failed', finished_at = now()
    where id = (p_data->>'runId')::uuid and status = 'rendering'
    returning id into signal_run;
    if found then
      perform wtd.append_wiki_history('## Run ' || signal_run || E'\n\n' ||
        now()::text || ' · Publishing failed after retries. Last successful wiki remains available.');
    end if;
    perform pgmq.archive('wtd_signals', (p_data->>'messageId')::bigint);
    return jsonb_build_object('status', 'failed');

  when 'read_file' then
    return coalesce(
      (select body from wtd.wiki where path = p_data->>'path'),
      (select body from wtd.raw where path = p_data->>'path')
    );
  else
    raise invalid_parameter_value using message = 'Unknown backend action';
  end case;
end;
$$;

revoke all on function public.wtd_backend(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.wtd_backend(text, text, jsonb) to service_role;

create or replace function wtd.invoke_edge(route text, request_body jsonb default '{}')
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  base_url text;
  token text;
begin
  if route not in ('crm-import', 'signals-and-wiki/start', 'signals-and-wiki/build', 'signals-and-wiki/process', 'wiki-and-questions/ask', 'wiki-and-questions/feedback') then
    raise invalid_parameter_value using message = 'Unsupported backend route';
  end if;
  select project_url into base_url from wtd.settings;
  select decrypted_secret into token from vault.decrypted_secrets where name = 'wtd_trigger_token';
  if base_url is null or token is null then
    raise object_not_in_prerequisite_state using message = 'Wake the Dead backend is not configured';
  end if;
  return net.http_post(
    url := base_url || '/functions/v1/' || route,
    body := request_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-wtd-token', token),
    timeout_milliseconds := 30000
  );
end;
$$;

revoke all on function wtd.invoke_edge(text, jsonb) from public, anon, authenticated, service_role;
