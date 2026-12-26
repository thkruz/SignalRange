# Release runbook (v2.0.0)

A push to `main` deploys to production (`.github/workflows/deploy-pipeline.yml`: `pnpm run build`, then
`wrangler deploy --config wrangler.jsonc --env production`). There is no other release step, so everything
the build needs must be in place before the merge.

## 1. Freeze content and audio

- [ ] All player text is final.
- [ ] Voice lines are recorded in one batch after the text is final and before the release candidate (`pnpm run vo-manifest`, then `scripts/vo-generate.mjs`). Text changed after recording means recording again.
- [ ] [Credits and licenses](../public/credits.txt) has no "unknown, owner to confirm" entry left.
- [ ] `node scripts/curriculum-matrix.mjs` leaves `docs/curriculum/` unchanged (or commit the new files).
- [ ] Full test round is green: typecheck, lint, unit tests, browser specs, `pnpm run bundle:budget`.

## 2. Upload the files that are not in git

Media under `public/assets/campaigns/` (audio, images, 3D scene files), `public/assets/characters/` and
`public/assets/achievements/` is ignored by git. The deploy workflow does not upload it. It is served from the
R2 bucket `signal-range-assets`.

- [ ] Work from the checkout that holds the final files. A fresh worktree does not have all of them.
- [ ] `pnpm run r2:sync:dry`, read the list, then `pnpm run r2:sync`.
- [ ] `pnpm run r2:sync:dry` again: nothing left to upload.
- [ ] Open one new file of each kind (voice line, image, `.glb`) on the public asset domain.
- [ ] If `keeptrack-embed.lock.json` or `tle-sets.lock.json` changed, the objects they name exist in R2.

Do not use `--delete`: the previous version still needs its files. Do not overwrite a file that the previous
version loads with a different one under the same name, because a rollback does not restore assets.

## 3. Database and functions

- [ ] List the files in `supabase/` that are new since the last release. The owner applies migrations and deploys functions by hand, before the merge.
- [ ] Confirm the production build has its `PUBLIC_*` settings (see `deploy.md`), in particular `PUBLIC_ASSETS_BASE_URL`.

## 4. Version bump

- [ ] `package.json`: `"version": "2.0.0"`. The app shows this value.
- [ ] `src/release-notes/whats-new.json`: the owner approves the text for 2.0.0, then remove `"draft": true`. A test fails while the version in `package.json` has a draft.
- [ ] `node scripts/changelog.mjs 2.0.0 v1.1.0 HEAD`, then read and commit `CHANGELOG.md`.
- [ ] The badge in `README.md` reads `package.json` on `main`. Nothing to edit.
- [ ] Commit on `dev`, then open the pull request from `dev` to `main`.

## 5. Record the current production version

- [ ] `pnpm exec wrangler deployments list --name signal-range`
- [ ] Write down the version ID that is live now. This is the rollback target.

## 6. Deploy

- [ ] Merge the pull request into `main` and wait for the Deploy Pipeline to finish.
- [ ] `pnpm exec wrangler deployments list --name signal-range` shows a new version.
- [ ] `node scripts/smoke-check.mjs https://app.signalrange.space --commit <merge commit>` passes. It sends no writes. If it reports a bot challenge, let it through in the firewall rules first.
- [ ] On the production site: the home page loads, one mission of each campaign starts, a voice line plays, a 3D station loads, a saved game from 1.1.0 loads, the version reads 2.0.0.

## 7. Tag and release notes

- [ ] `git tag -a v2.0.0 -m "v2.0.0" <merge commit>`, then `git push origin v2.0.0`.
- [ ] `gh release create v2.0.0 --title "SignalRange 2.0.0" --notes-file <notes file>`. Start from the section in `CHANGELOG.md`. Notes: new campaigns and 3D rooms, changes to saved games, known limits (one of them: Safari is not tested), minimum hardware.

### Backfill old tags

The remote has no tags (checked 2026-12-24). Local tags `v1.0.1`, `v1.0.2`, `v1.0.3` and `v1.1.0` exist and each matches its
`package.json` version.

- [ ] `git push origin v1.1.0` (commit `5faa2bf2`), and the other three if wanted.
- [ ] `v1.0.0` has no tag. The candidate is commit `17e9a7ca`, which set the version to 1.0.0. The owner confirms that it is what shipped before creating the tag.

## 8. Docs and home site

Both are separate repositories.

- [ ] Docs site before the app: the mission briefs of Campaign 3 (`campaign-3/opening-2` to `opening-6`) and the guide links of Campaign 6 (`campaign-6/scenario-1` to `scenario-16`) open pages that are not published yet.
- [ ] Docs site: Campaign 6 pages, the new mission lists, the curriculum files from `docs/curriculum/`, the minimum hardware spec, the credits.
- [ ] Home site: regenerate its catalog with `npx tsx scripts/export-home-catalog.mts <path to the home checkout>/src/data/signalrange-catalog.json`, then publish the release post.
- [ ] Open the mission briefs from the app and check that each link reaches a page.

## Rollback

1. `pnpm exec wrangler deployments list --name signal-range` and pick the version ID recorded in step 5.
2. `pnpm exec wrangler rollback <version-id> --name signal-range -m "reason"`.
3. Run `deployments list` again and check that the old version is live, then load the site.
4. Revert the merge on `main` in a new pull request. Until then, the next push to `main` deploys the bad code again (the revert push deploys the reverted build).

A rollback changes only the Worker version. It does not undo R2 uploads, database migrations, functions or
saved games already written by 2.0.0. Before the release, check what 1.1.0 does with a 2.0.0 save (not tried).

## Related

- [Minimum hardware (draft)](minimum-hardware.md)
- [Feedback screenshot library](screenshot-library.md)
