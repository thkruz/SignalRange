# Browser support

What a player needs, and what was tested. `public/browser-check.js` shows a notice in browsers that are too old,
`src/graphics/graphics-check.ts` one on computers that cannot draw 3D.

## Versions

| Browser | Oldest version | Tested |
|---|---|---|
| Chrome, Edge, Brave | 120 | All end-to-end tests run in Chromium |
| Firefox | 121 | See the table below |
| Safari | 17.2 | Not tested, and 2.0.0 is released that way (decided 2026-12-26: no Mac that Apple still supports is available). WebKit on Windows (below) is not Safari: it draws and plays sound in another way |

The versions come from the features that the game uses without a fallback: `:has(a)`, CSS nesting without `&`, `dialog`,
`structuredClone` and `toSorted`. JavaScript that is too new for a browser also ends in the notice.

## Results, December 2026

Playwright 1.57 on Windows with a graphics card, 1366 x 768. The computer was busy with other work, so the loading times
are on the long side. "Opens in" is the time from the address to the drawn scene.

| Page | Brave | Firefox 144 | WebKit 26 on Windows |
|---|---|---|---|
| Campaign list | Opens | Opens | Opens |
| Mission lists of campaigns 1, 3 and 6 | Not in this run | Opens | Opens |
| Campaign 1, mission 1 (3D rooms) | Opens in 16 s, smooth | Opens in 64 s (123 s at worst), then smooth for a minute | Opens in 80 to 95 s on a busy computer, 31 ms per frame |
| Campaign 3, mission 1 (3D bench) | Not in this run | Opens in 8 s, smooth for a minute | Opens in 13 s, 27 ms per frame |
| Campaign 6, mission 1 (3D camp) | Opens in 10 s, smooth for a minute | Opens in 18 s, smooth for a minute | The painted camp opens. The 3D camp was not tested |

"Smooth" is 17 ms per frame, also for the slowest 5 percent of the frames.

## Known differences

- **Firefox has no `KHR_parallel_shader_compile`.** The shaders of a 3D room are built one after another, so the rooms
  of campaigns 1 and 2 take much longer to load than in Chrome, and the page stands still for a part of that time.
  `src/graphics/load-limit.ts` gives the scenes three times the usual time there. After that the mission goes on
  without the 3D room.
- **WebKit on Windows is slow to load the rooms of campaign 1.** It also gets three times the usual loading time. It has no `AudioContext`, so radio sound was not
  tested. Safari on a Mac has both a different graphics path and `AudioContext`.

## Run it again

```bash
npx playwright install firefox webkit
pnpm run build:e2e
pnpm run test:engines
```

`SR_ENGINES_SECONDS=60` makes each mission go on for a minute (20 seconds without it). The run prints one line with the
loading and frame times of each mission. It needs the campaign 6 art files (kept outside git). It is not a part of the normal end-to-end run. WebKit on Windows is
not Safari; use a Mac for a real answer.
