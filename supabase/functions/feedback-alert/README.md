# feedback-alert

Counts the feedback of the last 24 hours and sends one message when there is too much (#315). **Not deployed.**
The message holds two numbers: all reports, and the most reports from one account. It holds no text and no account id.

It needs `supabase/pending/signalrange_feedback_ops.sql` and these secrets:

- `FEEDBACK_ALERT_SECRET`: shared secret of the scheduler. Unset: every call is refused.
- `FEEDBACK_ALERT_WEBHOOK`: address of a private Discord webhook. Unset: a run that wants to alert fails with 500.
- `FEEDBACK_ALERT_TOTAL` (default 50) and `FEEDBACK_ALERT_TOP_ACCOUNT` (default 15): alert at this number or more.

Leave JWT verification on. Schedule one POST a day, in the same way as `feedback-prune`:

```
POST https://<project-ref>.supabase.co/functions/v1/feedback-alert
Authorization: Bearer <service role key>
x-alert-secret: <FEEDBACK_ALERT_SECRET>
```

To test it after the deploy, set `FEEDBACK_ALERT_TOTAL` to 1, send one report, call the function once and look for the
message. Then remove the setting. This alert must work before players can attach a screenshot.

Tests: `pnpm run test:edge`.
