-- Crash reports of the game (#328). NOT APPLIED. See README.md in this folder.
-- Written by the client-errors Edge Function only. A row holds no account, no address and no text of a player.
--
-- Rollback:
--   select cron.unschedule('signalrange-client-errors-prune');
--   drop function public.client_errors_submit(uuid, text, text, jsonb, integer, integer, integer);
--   drop function signalrange_private.prune_client_errors();
--   drop table signalrange_private.client_errors, signalrange_private.client_error_rate;

begin;

create table signalrange_private.client_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('error', 'rejection')),
  name text not null check (char_length(name) <= 60),
  message text not null check (char_length(message) <= 300),
  frames jsonb not null default '[]' check (jsonb_typeof(frames) = 'array' and octet_length(frames::text) <= 8000),
  version text not null check (char_length(version) <= 100),
  commit_sha text not null check (commit_sha ~* '^([0-9a-f]{7,40}|unknown)$'),
  campaign text check (campaign ~ '^[a-z0-9-]{1,64}$'),
  scenario_id text check (char_length(scenario_id) <= 128)
);
create index client_errors_created_idx on signalrange_private.client_errors (created_at desc);
alter table signalrange_private.client_errors enable row level security;
revoke all on signalrange_private.client_errors from public, anon, authenticated;
grant all on signalrange_private.client_errors to service_role;
comment on table signalrange_private.client_errors is 'Crash reports. Deleted after 90 days. The text comes from browsers anyone can control: treat it as untrusted data.';

-- Rate-limit ledger. The session is a random id of one visit. It is not on the reports, so they cannot be put together.
create table signalrange_private.client_error_rate (
  id bigint generated always as identity primary key,
  session uuid not null,
  created_at timestamptz not null default now()
);
create index client_error_rate_session_idx on signalrange_private.client_error_rate (session, created_at desc);
create index client_error_rate_created_idx on signalrange_private.client_error_rate (created_at desc);
alter table signalrange_private.client_error_rate enable row level security;
revoke all on signalrange_private.client_error_rate from public, anon, authenticated;
grant all on signalrange_private.client_error_rate to service_role;

-- Checks the limits and stores in one transaction. The lock keeps two calls from taking the same last slot.
-- A batch that does not fit whole is refused whole.
create function public.client_errors_submit(
  p_session uuid, p_version text, p_commit text, p_reports jsonb, p_hour integer, p_day integer, p_global_hour integer
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  wanted integer := jsonb_array_length(p_reports);
  used integer;
  oldest timestamptz;
begin
  if wanted < 1 or wanted > 5 then raise exception 'bad batch'; end if;
  perform pg_advisory_xact_lock(hashtext('signalrange_client_error_rate'));
  delete from signalrange_private.client_error_rate where created_at < now() - interval '2 days';

  select count(*), min(created_at) into used, oldest
    from signalrange_private.client_error_rate where session = p_session and created_at > now() - interval '1 hour';
  if used + wanted > p_hour then
    return jsonb_build_object('allowed', false, 'scope', 'hour',
      'retry_after_sec', greatest(1, ceil(extract(epoch from (oldest + interval '1 hour' - now())))));
  end if;

  select count(*), min(created_at) into used, oldest
    from signalrange_private.client_error_rate where session = p_session and created_at > now() - interval '1 day';
  if used + wanted > p_day then
    return jsonb_build_object('allowed', false, 'scope', 'day',
      'retry_after_sec', greatest(1, ceil(extract(epoch from (oldest + interval '1 day' - now())))));
  end if;

  select count(*), min(created_at) into used, oldest
    from signalrange_private.client_error_rate where created_at > now() - interval '1 hour';
  if used + wanted > p_global_hour then
    return jsonb_build_object('allowed', false, 'scope', 'global',
      'retry_after_sec', greatest(1, ceil(extract(epoch from (oldest + interval '1 hour' - now())))));
  end if;

  insert into signalrange_private.client_error_rate (session) select p_session from generate_series(1, wanted);
  insert into signalrange_private.client_errors (kind, name, message, frames, version, commit_sha, campaign, scenario_id)
  select r->>'kind', r->>'name', r->>'message', r->'frames', p_version, p_commit, r->>'campaign', r->>'scenarioId'
  from jsonb_array_elements(p_reports) r;
  return jsonb_build_object('allowed', true, 'stored', wanted);
end;
$$;
revoke all on function public.client_errors_submit(uuid, text, text, jsonb, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.client_errors_submit(uuid, text, text, jsonb, integer, integer, integer) to service_role;

create function signalrange_private.prune_client_errors()
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  pruned integer;
begin
  delete from signalrange_private.client_error_rate where created_at < now() - interval '2 days';
  delete from signalrange_private.client_errors where created_at <= now() - interval '90 days';
  get diagnostics pruned = row_count;
  return pruned;
end;
$$;
revoke all on function signalrange_private.prune_client_errors() from public, anon, authenticated;
grant execute on function signalrange_private.prune_client_errors() to service_role;

select cron.schedule('signalrange-client-errors-prune', '50 8 * * *', 'select signalrange_private.prune_client_errors();');

commit;
