# Campaign timing

## Repeat the local campaign benchmark

From the repository root, build once and time the second command. Use the
machine's shared Playwright lock when running alongside other sessions.

```sh
pnpm run build:e2e
pnpm exec playwright test --config scripts/e2e/campaign.config.mjs
```

This profile runs every full-completion file against the prebuilt development
bundle in `dist-e2e`. It uses installed Brave on Windows by default. Set
`SR_E2E_BROWSER` to another installed Chromium executable if needed. It uses
12 local workers, one serial playthrough per file, zero retries and no video.
Use `--workers=6` to compare at the original concurrency. Check the final
pass count and require zero failures and skips. Playwright's elapsed time
excludes the build. Real-time audio and performance specs use the regular
Playwright config and its separate concurrency settings.

## Writing scenarios

Campaign playthroughs advance the development build's 60 Hz simulation explicitly.
Time between Playwright actions does not spend a mission countdown. The browser
still renders and processes input, workers and network responses normally.

- `MissionControlPage.gotoScenario`, `openFrontlineScenario` and `startAtCheckpoint`
  install the clock before navigation. For a direct `page.goto`, use
  `test.use({ testClock: true })` with `fixtures/test-fixtures`. For a page created
  in `beforeAll`, call `await installCampaignClock(page)` before navigating.
- Wait for the opening scene and the running simulation with
  `waitForSimulationReady(page)`. If a scenario has its own startup flow, call
  `waitForClock(page)` after starting it.
- For a required observation or hold, use `simAdvance(page, ms)`. It runs the
  equipment and objective checks on every tick, including after worker stalls.
- For a state change, use `advanceUntil` with a specific condition and a simulated
  time budget. Check the resulting UI as a player would. A Playwright timeout
  alone cannot move equipment or finish an objective.
- After clicking a player's time-skip button, use `playSkip(page)`. A jump in
  mission time does not count towards an observation window.
- Keep real-time audio, frame-rate and browser timer tests on the normal browser
  clock. Identify the measurement that requires real time in the spec.

```ts
await advanceUntil(page, () => executeBtn.isEnabled(), {
  maxMs: 10000,
  message: 'source and target ready for handover',
});
await expect(executeBtn).toBeEnabled();
await executeBtn.click();
```

Set `E2E_CLOCK_TRACE=1` to log simulated time per successful condition.
`SR_E2E_BURST=0` explicitly selects wall-clock pacing for diagnosis.
In static mode rebuild the development bundle with `E2E_REBUILD=1` after
application changes. A missing clock hook fails the test.
