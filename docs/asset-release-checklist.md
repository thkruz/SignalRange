# Asset release checklist

Campaign media is not in git. Run these before a release, and again after any change to a card, a clip or a campaign's dialog, on a checkout with `public/assets` synced.

1. `pnpm card-manifest` writes `card-manifest.json` (path, size, SHA-256). It fails when a campaign names a card that has no file.
2. `pnpm vo-manifest --campaign <nats|nats-eu|...>` writes `<campaign>-vo-manifest.json`: for each clip the file it plays, its SHA-1 (the take id in `vo-takes.json`), the model and the voice, plus the mp3 files that no code names (`orphans`). Regenerate it after a new or approved take and after a dialog change.
3. `pnpm asset-audit` writes `asset-audit-report.md`: missing files and files no code names. It matches text, so check a file by hand before you remove it.
4. `npx vitest run test/campaigns/campaign-card-images.test.ts test/campaigns/campaign-audio-assets.test.ts`

The generated files are gitignored. Upload is a separate step (`scripts/sync-r2-assets.js`).

The upload removes the metadata of every file (`scripts/strip-metadata.js`): no prompt, model or tool name reaches the bucket. Files that go to
storage in another way are cleaned first with `node scripts/strip-metadata.js --write <folder>`.
