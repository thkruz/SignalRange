# Hand-seeded mutations (Phase 54a)

Each mutation was applied ALONE to a throwaway copy of the pure modules and their tests (never in this worktree), the instruments test files were run, and every one made at least one test fail. The app has no Stryker setup and none was added; the library has its own scoped Stryker run in lib/rftk/packages/network/MUTATIONS.md.

T1 mutates the library file (lib/rftk/packages/network/src/measure.ts) in the copy, because the forward level is computed there; the rest mutate src/ham/instruments.

| Id | Mutation | Tests failing | First failing test |
|---|---|---|---|
| T1 | use 10 log instead of 20 log on S21 magnitude | 6 | two-tone.test.ts > the 30 dB example a -10 dBm tone through the 30 dB pad is -40 dBm to 1e-9 dB |
| T2 | swap S21 and S12 | 7 | two-tone.test.ts > asymmetric full network forward uses S21 and reverse uses S12, and they differ |
| T3 | treat an absent channel as zero (no refusal) | 1 | two-tone.test.ts > missing channels one-path file: forward two-tone works, reverse and every four-term operation are refused with a typed reason |
| T4 | nearest-point lookup instead of exact | 4 | two-tone.test.ts > blocked extrapolation below the first point, above the last, and between points are refused |
| T5 | allow extrapolation above the last point | 2 | two-tone.test.ts > blocked extrapolation below the first point, above the last, and between points are refused |
| T6 | return a finite level at a null | 4 | two-tone.test.ts > nulls reports "no measurable transmission" and no numeric level at an exact S21 null |
| T7 | apply tone A's loss to tone B | 7 | two-tone.test.ts > the 30 dB example a -10 dBm tone through the 30 dB pad is -40 dBm to 1e-9 dB |
| T8 | validator accepts an extra key | 2 | envelope.test.ts > envelope validator rejects an extra top-level key (no serial number field exists) |
| T9 | validator fills a default for a missing key | 1 | envelope.test.ts > envelope validator rejects a missing required key: durationMs |
| T10 | 'unknown' coerced to 0 | 1 | envelope.test.ts > envelope validator preserves 'unknown' as a distinct stated value |
| T11 | source 'recorded' reported as 'live' | 1 | two-tone.test.ts > missing channels a file whose channels were not declared is marked undeclared and four-term is refused; forward still works |
| T12 | import marks channels declared when the caller did not say | 2 | two-tone.test.ts > missing channels a file whose channels were not declared is marked undeclared and four-term is refused; forward still works |

Baseline in the copy: 74 passed, 0 failed.
