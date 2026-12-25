# Minimum hardware (draft)

**Draft, not a tested minimum.** No low-end machine has run the game. Do not publish these values as a
promise before a run on a machine of that class.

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
- Run the script on a laptop with integrated graphics.
- Firefox and WebKit: see [browser-support.md](browser-support.md) (this script needs a Chromium browser).
