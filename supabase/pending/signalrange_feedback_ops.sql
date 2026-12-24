-- Reading side of player feedback: the export for triage (#314) and the daily count (#315). NOT APPLIED. See README.md.
-- Adds objects only. Service role only.
--
-- Rollback:
--   drop function public.feedback_triage_rows(integer);
--   drop function public.feedback_day_counts();
--   drop view signalrange_private.feedback_triage;

begin;

-- What triage may see: no account id, no game state, no picture.
create view signalrange_private.feedback_triage with (security_invoker = true) as
  select q.id, q.created_at, q.category, q.message, q.risk_flags,
    q.snapshot->>'scenarioId' as scenario_id, q.snapshot->>'route' as route,
    q.snapshot->>'version' as version, q.snapshot->>'commit' as commit_sha,
    (q.screenshot_path is not null) as has_screenshot
  from signalrange_private.qa_feedback q
  where q.status = 'new';
revoke all on signalrange_private.feedback_triage from public, anon, authenticated;
revoke all on signalrange_private.feedback_triage from service_role;
grant select on signalrange_private.feedback_triage to service_role;

create function public.feedback_triage_rows(p_limit integer default 50)
returns setof signalrange_private.feedback_triage language sql stable security invoker set search_path = '' as $$
  select * from signalrange_private.feedback_triage order by created_at limit greatest(1, least(p_limit, 200));
$$;

create function public.feedback_day_counts()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('total', coalesce(sum(n), 0), 'top_account', coalesce(max(n), 0))
  from (select count(*) as n from signalrange_private.qa_feedback where created_at > now() - interval '1 day' group by user_id) per_account;
$$;

revoke all on function public.feedback_triage_rows(integer) from public, anon, authenticated;
revoke all on function public.feedback_day_counts() from public, anon, authenticated;
grant execute on function public.feedback_triage_rows(integer) to service_role;
grant execute on function public.feedback_day_counts() to service_role;

commit;
