# Feedback triage

Player feedback is untrusted data, whether it has a flag or not. A flag is only a hint: it misses reworded attacks and
look-alike letters. So no step gives player text to a model that has tools, and no text of a player decides an action.

```
node scripts/feedback/export.mjs --out feedback.json          # needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
node scripts/feedback/triage.mjs --in feedback.json --out triage.json
node scripts/feedback/file-issues.mjs --in feedback.json --triage triage.json                     # prints only
node scripts/feedback/file-issues.mjs --in feedback.json --triage triage.json --repo <owner/name> --apply
```

1. **export** reads new rows through `signalrange_private.feedback_triage` (no account id, no game state, no picture) and
   writes them inside `untrusted_feedback`. It prints counts only. It needs `supabase/pending/signalrange_feedback_ops.sql`.
2. **triage** starts a model with no tools, no MCP server, no settings and no database keys. The answer has a fixed schema.
3. **file-issues** checks the answer and files from fixed fields. No model takes part. These rows are held: a row with a
   flag, a row that the model suspects, and a row without a valid answer. To file a held row, the owner reads it and names
   its id with `--approve <id,id>`. A row without a valid answer cannot be approved; run the triage again.

The issue repository must be private and needs the label `player-feedback` once
(`gh label create player-feedback --repo <owner/name>`). A row that has an issue is not filed again.
The files hold player text: keep them out of git and delete them after use. Do not open them in a session that has tools.
Screenshots are not part of this path yet; the export only says that there is one.

Tests: `test/scripts/feedback-triage.test.ts`.
