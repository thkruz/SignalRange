-- "Download my data" and "Delete my SignalRange data" (#336). NOT APPLIED. See README.md in this folder.
-- Client side: src/user-account/account-data.ts. Until this is applied, the download says that achievements and
-- feedback are missing, and the delete does nothing and says so.
--
-- Every function is security invoker, so the policies below decide what a player reaches: only rows of their own.
-- The shared tables public.users and public.achievements are not touched.
--
-- Rollback:
--   drop function public.signalrange_my_feedback();
--   drop function public.signalrange_delete_my_feedback();
--   drop policy players_read_own_feedback on signalrange_private.qa_feedback;
--   drop policy players_delete_own_feedback on signalrange_private.qa_feedback;
--   drop policy players_read_own_feedback_rate on signalrange_private.feedback_rate;
--   drop policy signalrange_players_read_own_achievements on public.user_achievements;
--   drop policy signalrange_players_delete_own_achievements on public.user_achievements;
--   revoke select, delete on signalrange_private.qa_feedback from authenticated;
--   revoke select on signalrange_private.feedback_rate from authenticated;
--   Table grants on public.user_achievements: go back to what the check in README.md showed before.

begin;

-- The grants below are safe only where row level security is on. This file does not switch it on: user_achievements is
-- shared with KeepTrack, and switching it on without KeepTrack's own policies would hide its rows from it.
do $$
declare
  t text;
begin
  foreach t in array array['user_achievements', 'scenario_progress', 'checkpoints', 'app_preferences', 'user_app_summary'] loop
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = format('public.%I', t)::regclass) then
      raise exception 'Row level security is off on public.%. Settle that first.', t;
    end if;
  end loop;
end;
$$;

-- 1. Achievements: only the SignalRange rows of the shared table.
grant select, delete on public.user_achievements to authenticated;
create policy signalrange_players_read_own_achievements on public.user_achievements
  for select to authenticated using (user_id = (select auth.uid()) and app_id = 'signalrange');
create policy signalrange_players_delete_own_achievements on public.user_achievements
  for delete to authenticated using (user_id = (select auth.uid()) and app_id = 'signalrange');

-- 2. Feedback. The schema stays closed to PostgREST, so the two functions are the only way in.
grant select, delete on signalrange_private.qa_feedback to authenticated;
create policy players_read_own_feedback on signalrange_private.qa_feedback
  for select to authenticated using (user_id = (select auth.uid()));
create policy players_delete_own_feedback on signalrange_private.qa_feedback
  for delete to authenticated using (user_id = (select auth.uid()));
grant select on signalrange_private.feedback_rate to authenticated;
create policy players_read_own_feedback_rate on signalrange_private.feedback_rate
  for select to authenticated using (user_id = (select auth.uid()));

-- One key per table of the feedback schema. The client needs every key.
create function public.signalrange_my_feedback()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'qa_feedback', coalesce((
      select jsonb_agg(to_jsonb(q) order by q.created_at)
      from signalrange_private.qa_feedback q where q.user_id = (select auth.uid())), '[]'::jsonb),
    'feedback_developers', coalesce((
      select jsonb_agg(to_jsonb(d))
      from signalrange_private.feedback_developers d where d.user_id = (select auth.uid())), '[]'::jsonb),
    'feedback_rate', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at)
      from signalrange_private.feedback_rate r where r.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

-- Screenshots in the feedback-screenshots bucket lose their row here; feedback-prune removes such files after a day.
create function public.signalrange_delete_my_feedback()
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  removed integer;
begin
  delete from signalrange_private.qa_feedback where user_id = (select auth.uid());
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.signalrange_my_feedback() from public, anon;
revoke all on function public.signalrange_delete_my_feedback() from public, anon;
grant execute on function public.signalrange_my_feedback() to authenticated;
grant execute on function public.signalrange_delete_my_feedback() to authenticated;

commit;
