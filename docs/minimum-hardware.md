# Minimum hardware (draft)

**Draft, not a tested minimum.** No machine near this minimum has run the game. A 2013 laptop below it and a 2024
Surface above it have: see their sections. Do not publish these values as a promise before a run on a machine of that class.

## Measured on 2026-12-24

One run of `pnpm run perf:frames` (raw numbers: [perf-frame-time.json](perf-frame-time.json)): headless
Brave, 1366 x 768, processor slowed 4 times, on an i9-13900K (32 threads, 64 GB) with an RTX 4090. The
graphics card was not slowed. The arrow keys were pressed for 20 seconds in each scene.

| Scene | Median frame | p95 frame | Worst frame | Time to the Start button |
|---|---|---|---|---|
| C1 mission 1, operations room (3D) | 16.7 ms | 300.1 ms | 433.3 ms | 28.6 s |
| C1 mission 1, at the computer | 16.7 ms | 50.0 ms | 133.4 ms | 5.0 s |
| C6 mission 1, training camp (3D) | 16.7 ms | 33.4 ms | 183.3 ms | 7.4 s |

The operations room is the problem: 1 frame in 20 took 0.3 s or more. The cause was not examined. The first
scene of the run also pays for the first download, so its load time is not comparable with the others.

## A 2013 laptop (2026-12-26)

2 cores and 4 threads, 8 GB, Intel HD 4000, with macOS 15 through an unofficial patch. The graphics worked only in a
test WebKit 18.0 and in Chromium 151 with OpenGL. Safari 18.6 and Chromium 159 showed no 3D there.

These numbers are from C3 mission 1 before two faults were fixed. They do not show what this laptop can do.

| Before the fixes | Result |
|---|---|
| Start to a bench that can be used | 36 to 95 s with one window, 208 s with a second 3D window in use |
| Frame time while the view turns | median 1.7 s, p95 2.0 to 3.1 s |
| Simulated receiver | sound breaks up |

- The grass was drawn without an index. With one, a draw of it went from 1,228 to 112 ms on this laptop.
- The test build wrapped its code in `eval`. In the test WebKit, that made the simulated receiver 12 times slower
  (181 ms for a block, 15 ms without it). The release build never had this.

Measure the laptop again with both fixes before you decide whether it is below the minimum.

## A Surface Pro 10 (2026-12-26)

Core Ultra 5 135U with built-in Intel Graphics, 16 GB, Windows 11, Chromium 159, a window of 1440 x 831 at double pixel
density, on mains power. One recording of 8 seconds in each place, **before** the 3D quality changes below.

| Place | Frames per second | p95 frame |
|---|---|---|
| C1 operations room | 36.5 | 129 ms |
| C1 equipment room | 32.3 | 96 ms |
| C1 receiver screen | 60 | 19 ms |
| C3 bench, with the receiver and sound on | 60 | 25 ms |
| C6 inside the tent | 60 | 20 ms |
| C6 outside in the camp | 13.8 | 146 ms (longest 493 ms) |

C1 opened in about 20 s, C3 in about 4 s, C6 in under 1 s and the camp within 4 s.

Changed since then: built-in graphics begin with fewer pixels, the game remembers the level that worked, the speed
rule also looks at how long the graphics card needs, and there is a "3D quality" setting. Measure again on this
computer, after the camp has been open for a minute, on Automatic and on Low.

## Draft specification

| | Minimum |
|---|---|
| Processor | 4 cores, from the last 6 years |
| Memory | 8 GB |
| Graphics | WebGL 2 with hardware acceleration |
| Screen | 1366 x 768 |
| Browser | a current Chrome, Edge, Brave or Firefox |

The processor, memory, graphics and browser rows are assumptions. This run measured none of them: it used
one Chromium browser on a fast machine, and a slowed fast processor is not the same as a slow one.

## Before this stops being a draft

- Find out why the operations room stutters, then measure again.
- Measure the Surface again with the 3D quality changes.
- Firefox and WebKit: see [browser-support.md](browser-support.md) (this script needs a Chromium browser).
