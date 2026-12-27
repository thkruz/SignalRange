# Pending migrations

Files here are not applied by `supabase db push` or `db reset`. Each one waits for a rollout step.

## signalrange_feedback_revoke_old_rpc.sql

Closes the old client write path (`public.submit_signalrange_feedback` and direct table inserts).
Apply it only after all of these are true:

1. The migrations in `supabase/migrations/` are applied.
2. `feedback-submit` is deployed and a real submission has been smoked.
3. The released client sends feedback through the function.

Then copy it into `supabase/migrations/` with a timestamp later than every migration already applied
(the CLI refuses out-of-order files without `--include-all`) and push. Rollback is in the file header.

## signalrange_account_data.sql

Lets a player download and delete their own achievements and feedback (#336). Apply it before the release that shows
"Your data" in the profile window; until then the delete button changes nothing and says so. Before you apply it:

1. Record the policies and grants that are on `public.user_achievements` now (`pg_policies`,
   `information_schema.role_table_grants`), because KeepTrack shares the table. The file stops if row level security is off.
2. Check that the live policies of `scenario_progress`, `checkpoints`, `app_preferences` and `user_app_summary` let a player
   read and delete their own rows, as `docs/schema-migration.sql` says.
3. After it, download and delete with a test account that has a row in every table.

## signalrange_client_errors.sql

Tables and functions for crash reports (#328). Needs `pg_cron`, like the feedback migrations. It adds objects only. Apply it
before `client-errors` is deployed; the other steps are in `supabase/functions/client-errors/README.md`.

## signalrange_feedback_ops.sql

The read-only view for the triage export (#314) and the daily count for `feedback-alert` (#315). It adds objects only. Apply
it after the migrations in `supabase/migrations/`.
