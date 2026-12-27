# Feedback screenshot library

The feedback form (`src/feedback/feedback-capture.ts`) uses `html2canvas` 1.4.1. It stays for now.

## Facts, read from npm and GitHub on 2026-12-24

| Package | Latest | Releases in 12 months | Drop-in |
|---|---|---|---|
| `html2canvas` | 1.4.1 (2022-01-22) | 0 | in use |
| `html2canvas-pro` | 2.6.9 (2026-12-21) | 48 | yes, a fork with the same API |
| `modern-screenshot` | 4.7.0 (2026-04-16) | 2 | no |
| `html-to-image` | 2.3.5 (2026-12-24) | 19 | no |
| `@zumer/snapdom` | 3.11.1 (2026-12-23) | 59 | no |

`html2canvas` is not archived. It has one npm maintainer and 1,053 open issues.

## Comparison with html2canvas-pro

The same page was captured with both libraries in headless Chromium, and the two pictures were compared
pixel by pixel. The test did not use the options and `onclone` workarounds of `feedback-capture.ts`.

| View | Pixels that differ | What you see |
|---|---|---|
| C3 mission 1 bench | 0.42 % | the same |
| C6 mission 1 camp | 0.57 % | the same |
| C6 mission list | 18.38 % and 17.55 % (two runs) | the `html2canvas-pro` picture is faded |

The rule for a change was that the screenshot looks the same. It does not on the mission list, so the
library stays. The cause of the fade was not examined (an entrance animation that starts again in the
cloned page is one suspect).

Both libraries draw letter-spaced headings with wrong gaps. In both, the 3D view of the two missions was
black; this was not compared with the live view or tried with a graphics card.

## Look again when

A browser update breaks the capture, or a security advisory is published for `html2canvas`. Try
`html2canvas-pro` first and check the mission list.
