# client-errors

Stores crash reports of the game: uncaught errors and rejected promises (#328). **Not deployed.**

A row holds the kind, the error name, a cleaned message, up to 15 frames (function, file, line, column), the game version,
the commit, the campaign and the mission. It holds no account, no session, no address and no text of a player.
`_shared/error-report-rules.ts` is a copy of `src/logging/error-report-rules.ts`; a test compares them. The message rules
take out quoted text, links, mail addresses, long numbers and long tokens. They cannot know a word that stands without
quotes, so **never put text of a player in the message of a thrown error**.

Limits: 10 reports in an hour and 30 in a day for one visit, 300 in an hour for everybody. The visit id is a random
number that lives as long as the page. It is only in the rate table, which is cleared after two days. Reports are deleted
after 90 days.

Reports are off until the player presses "Allow" on the consent banner of the game or turns them on under Settings, Privacy.
A player who answered the banner before it named crash reports stays off.

## Before it goes live

1. Apply `supabase/pending/signalrange_client_errors.sql` (see `supabase/pending/README.md`).
2. Deploy the function with JWT verification on. The game sends the public anon key as the bearer, so that key must be a
   JWT. With a key of the form `sb_publishable_...` the gateway refuses every report.
3. Put this on the privacy page: "**Crash reports, only if you allow it.** When the game has an error, it can send us the
   error, the place in our code, the game version and the mission. It does not send your name, your email or anything you
   typed. We delete crash reports after 90 days. You can turn them on or off in the game: Settings, Privacy."
4. Build the game with `PUBLIC_ERROR_REPORTS_LIVE=true`. Without it the game has no listener and shows no setting.
5. Cause an error in a mission and read the row back.

## Top errors of the week

Run this in the SQL editor. The text comes from browsers that anyone can control, so treat the result as untrusted data.

```sql
select name, message, frames->0->>'file' as file, frames->0->>'line' as line, frames->0->>'col' as col,
  count(*) as reports, count(distinct scenario_id) as missions, min(version) as first_version, max(version) as last_version,
  max(created_at) as last_seen
from signalrange_private.client_errors
where created_at > now() - interval '7 days'
group by 1, 2, 3, 4, 5
order by reports desc, last_seen desc
limit 20;
```

To see the source file and line, save the rows as JSON and run
`node scripts/client-errors/map-stack.mjs <folder with the maps> <rows.json>`. The maps stay out of the public site; make
them with a production build of the same commit.

Tests: `pnpm run test:edge`.
