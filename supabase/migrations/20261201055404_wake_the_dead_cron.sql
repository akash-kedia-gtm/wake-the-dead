create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- The HTTP queue temporarily holds the trigger token. Sandbox it from app roles.
revoke all on net.http_request_queue from public, anon, authenticated;

create function wtd.invoke_edge(route text, request_body jsonb default '{}')
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  base_url text;
  token text;
begin
  if route not in ('crm-import', 'signals-and-wiki/start', 'signals-and-wiki/process', 'wiki-and-questions/ask') then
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

-- Checking dates each day preserves a 14-day interval across month boundaries.
-- These are UTC times. The first viewable wiki is built after the first queue run.
select cron.schedule('wtd-crm-import', '0 2 * * *', $job$
  select wtd.invoke_edge('crm-import')
  where exists (
    select 1 from wtd.schedules where task = 'crm'
    and next_run_on <= (now() at time zone 'UTC')::date
  ) and exists (select 1 from wtd.settings where project_url is not null)
$job$);

select cron.schedule('wtd-signals-start', '0 3 * * *', $job$
  select wtd.invoke_edge('signals-and-wiki/start')
  where exists (
    select 1 from wtd.schedules where task = 'signals'
    and next_run_on <= (now() at time zone 'UTC')::date
  ) and exists (select 1 from wtd.settings where project_url is not null)
$job$);

select cron.schedule('wtd-signals-process', '* * * * *', $job$
  select wtd.invoke_edge('signals-and-wiki/process')
  where exists (select 1 from pgmq.q_wtd_signals where vt <= now())
    and exists (select 1 from wtd.settings where project_url is not null)
$job$);
