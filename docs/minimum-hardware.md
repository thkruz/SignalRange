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

Measured again the same day with a lower start for built-in graphics, a remembered level and a "3D quality" setting
(build `045183e8`). The camera turned all the time, after a minute in each place.

| Place | 3D quality | Frames per second | p95 frame | Pictures shown per second |
|---|---|---|---|---|
| C1 operations room | Automatic / Low | 53.5 / 55.3 | 27 / 26 ms | 37.5 / 37.5 |
| C1 equipment room | Automatic / Low | 52.0 / 55.6 | 42 / 31 ms | 32.6 / 28.9 |
| C6 outside in the camp | Automatic / Low | 20.5 / 17.0 | 268 / 321 ms | 22.4 / 17.9 |

Automatic had gone down to the lowest level in both rooms, which is limited to 30 pictures per second.

The camp stopped for 192 to 310 ms each time the game asked the graphics card what is under the pointer. It no longer
waits for that answer. A third measurement (build `b430fd53`) showed no such stop, and what was left:

| Place | Frames per second | p95 frame | Longest gap |
|---|---|---|---|
| C6 outside in the camp | 23 to 27 | 67 to 79 ms | 140 ms |
| C1 operations room | 33 to 47 | 33 to 135 ms | 177 ms, always at one end of the sweep |

Both causes were found on a faster computer and changed:

- The camp drew 4.7 to 6 million triangles for each picture at the Low quality, nearly all of them grass. Plants and stones
  now have fewer triangles the farther away they are: 1.3 to 2.3 million.
- Five live screens of 1600 x 900 went to the graphics card in one picture, as sRGB textures, which is slow in Chromium on
  Windows. That picture took up to 144 ms there. They now go as plain colors, and the slowest picture took 54 ms.

A fourth measurement on the Surface (build `8f6ba293`, on Automatic, after a minute of turning) confirmed both:

| Place | Pictures shown per second | p95 | Longest gap |
|---|---|---|---|
| C6 outside in the camp | 29 to 30 | 49 to 50 ms | 83 ms |
| C1 operations room | 30 to 31 | 41 ms | 114 ms |

Small text on the wall screens could not be read from across the room, because the lowest level makes the picture 60 % as
wide. Rooms now go down to 30 pictures per second first, and make the picture smaller only if that is not enough.

The Surface still went down to the small picture. Its recording showed why: it kept its 30 pictures per second at the full
size, but each picture waited about 100 ms in the graphics card's queue, and the game took that for a card that is too
slow. The small picture waited just as long. At 30 pictures per second the game now judges by the pace alone. Without a
limit, the Surface draws 46 to 48 pictures per second at the full size and 50 to 54 at the small one.
The Surface
then confirmed it (build `baa6f51b`): it kept the full size, and the text on the wall screens could be read at the new
"Wall screen" place. It showed only 24.5 pictures per second, though. The limit of 30 cost more than it saved.

So Automatic now goes for 60 pictures per second first and looks second. There is no limit of 30 any more. Below 50
pictures per second it turns off contact shading, then the glow and the finest edges (in the camp also the grass
that is far away). Only when the pace is a good deal worse does it make the picture smaller. Built-in graphics start
without these effects and get them back after proving a steady 60. High keeps every effect at any pace.
On the Surface (build `61d4fb34`) Automatic settled at four fifths of the size. Turning the camera gave 53 pictures per
second in the operations room and 36 in the equipment room, where the version before gave 24.5. The camp gave 16 at the full
size without the extra effects and 40 to 43 at half size: most of its time goes with the number of pixels.

After that, the rooms and yards got fewer triangles, and the window view is drawn only where it can be seen (build
`fb914a16`). On the Surface, turning in the equipment room on Automatic rose to 45 pictures per second. The operations room
stayed at 53 and the camp at 41 to 42 (level 5).

Build `307c22d0` draws the lamps and keys of the racks together (half the draw calls in the equipment room). From four
fifths of the size on, the camp has no edge smoothing, no lens effect and a simpler ground. On the Surface,
turning on Automatic gave 52 pictures per second in both rooms. The camp gave 46 at four fifths of the size, 57 at two
thirds and 53 at half size.

That build drew some keys and lamps black from a distance. Build `f39c2fe4` corrects this and has smooth edges again at the
smallest size. The Surface confirmed both: the keys and lamps of Rack 1 kept their colors, and thin ropes in the camp look
more continuous. On Automatic it drew 52 pictures per second in the rooms, still or turning, and 44 while walking, without
one long frame. At the middle size the camp drew 46 pictures per second without edge smoothing and 35 with it.

The version before the presets (build `a6e20fae`) drew light without shine or reflections at the lowest levels. On the Surface
the camp then gave 26.5 pictures per second with every effect, 36.9 without contact shading, 47.4 at level 2 and 60 with the
simple light. Turning outside on Automatic gave 59 on average, and never less than 57.

## Graphics presets (2026-12-27)

The settings now have Automatic (the default), Potato, Low, Medium, High and Ultra, and each setting alone. They replace the
"3D quality" setting named in the measurements above: its Low is now Potato, and its High is still High. The table of
presets is in `src/graphics/graphics-settings.ts`. On a screen of normal
density, the smallest print on the equipment cannot be read on Potato. The line under the picture still reads out the lamps.

Pictures per second on the Surface while turning (build `f1ac2dbe`, Edge 159, 1440 x 810):

| Place | Potato | Low | Medium | High |
|---|---|---|---|---|
| Radio bench (not turning) | 60 | 60 | 60 | 60 |
| Camp | 60 | 60 | 49 | 28 |
| C1 operations room | 60 | 59 | 59 | 34 |
| C1 equipment room | 60 | 60 | 42 | 19 |

Standing still for a minute, Automatic gave 59.4 in the camp and 59.9 at the bench. Facing two racks in the equipment room it
gave 54.9, with 51.2 as the lowest reading, and Low gave 57.2. A picture a tenth smaller gave 60 there while turning. So Automatic
now takes that small step as soon as a room falls below about 54, and larger ones only where the pace is a good deal worse.

## Draft specification

| | Minimum |
|---|---|
| Processor | 4 cores, from the last 6 years |
| Memory | 8 GB |
| Graphics | WebGL 2 with hardware acceleration |
| Screen | 1366 x 768 |
| Browser | a current Chrome, Edge, Brave or Firefox. Safari is not tested |

The processor, memory, graphics and browser rows are assumptions. This run measured none of them: it used
one Chromium browser on a fast machine, and a slowed fast processor is not the same as a slow one.

## Before this stops being a draft

- Check on the Surface what fewer triangles give in the rooms, and what costs the time per pixel in the camp.
- Firefox and WebKit: see [browser-support.md](browser-support.md) (this script needs a Chromium browser).
