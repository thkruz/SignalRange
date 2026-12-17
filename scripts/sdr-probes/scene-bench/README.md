# Representative hybrid-scene benchmark (Phase 51 stage 2)

Processing cost per 131072-sample block at 8 MS/s (block signal time 16.384 ms) of the representative scene in
plan section 6, against the 0.60-of-real-time target. Blocks are processed back to back; nothing is paced and no radio
is used or touched.

## Run

```
node scripts/sdr-probes/scene-bench/build.mjs                       # bundles to C:/code/tmp/scene-bench/dist
node scripts/sdr-probes/scene-bench/run.mjs --rep 1                 # headed Brave, port 3321, writes rep1.json
node scripts/sdr-probes/scene-bench/run.mjs --rep 2
node scripts/sdr-probes/scene-bench/run.mjs --rep 3
node C:/code/tmp/scene-bench/dist/node-run.mjs C:/code/tmp/scene-bench/node.json 3700 305   # optional Node comparison
node scripts/sdr-probes/scene-bench/summarise.mjs                   # result.json and result.md
```

Each repetition runs three modes in one dedicated worker (3700 measured blocks after 305 warm-up blocks, 5 s of
signal): `today-wfm`, `today-nfm` (DspCore alone) and `scene` (DspCore with WFM plus the stand-ins). A repetition
takes about 2.3 minutes. Do not minimise or cover the Brave window. `summarise.mjs` also reads an optional
`load.json` (CPU load sampled before each repetition, written by hand).

## What is real and what is a stand-in

Real: `DspCore` (`src/sdr/engine/dsp-core.ts`): 4096-bin wideband spectrum, one channel (mix, 161-tap FIR, decimate by
16 to 500 kHz), rftk demodulator. Its per-stage times are taken from the clock calls DspCore makes around each stage.
Input is the built-in test signal.

| Stage in the scene | Stand-in | Parameters | Fairness |
|---|---|---|---|
| Hardware convert (shared) | rftk wasm `convert('cs8')` | 131072 cs8 samples to float | Real kernel. Fair. |
| Hardware add into the sum | TS loop, `sum[i] += hw[i]` | 262144 floats | Fair. |
| Recorded overlay: convert, resample, shift, sum | wasm convert of a 2 MS/s block; TS linear interpolation x4 to the grid; TS phasor-rotation mix and add | 32768 input samples, 131072 output samples | Optimistic: linear interpolation is cheaper than a real polyphase resampler. Real overlay rate is 2.048 MS/s (non-integer ratio); 2 MS/s used. |
| Four transmitters (2 FM, 2 AM) rendered at grid rate | TS rotating-phasor carrier, modulation updated every 16 grid samples (500 kHz content rate, one sin/cos per update), scaled add into the sum | 131072 samples each, renormalised per block | Fair to optimistic: no pulse shaping or pre-emphasis, no content decode. |
| One reservation, down | second rftk wasm pipeline: mix, 511-tap FIR, decimate by 32 (250 kHz), `takeDecimated` | 511 taps, 4096 output samples | Fair; it converts the cs8 again (slightly pessimistic, about 0.01). |
| One reservation, up, shift, subtract, noise fill | TS polyphase interpolation by 32 with the same 511 taps (16 taps per output), phasor mix back, subtract from the sum, xorshift noise per sample | 131072 outputs, about 4.2 M multiply-adds | Pessimistic: plain scalar TS with bounds checks, no SIMD. The plan's "fast kernels" column would cut it. It is the largest single item. |
| Combiner tail | TS limiter (clamp), power and peak measurement over the sum | 262144 floats | Fair; the per-source adds are charged to their stages. |
| Second VFO | second rftk wasm pipeline identical to DspCore's channel (161 taps, decimate 16) plus a real `ChannelReceiver` in NFM | 500 kHz to 50 kHz audio | Real kernels, fair. A shared first conversion could be cheaper. |

Not included: the worker-to-worker transfer hop (Stage 0: about 0.005), the audio worklet, main-thread drawing, and the
float input path. DspCore receives the hardware cs8 block, not the combined float sum, so the spectrum and channel
pipelines convert from cs8 as in Stage 0 rather than from the combiner output. The 25 % spectrum-duty row is derived:
the spectrum cost is counted on one block in four and removed on the others; DspCore itself cannot skip it.

## Limits

- Back-to-back processing runs at sustained clocks; a paced live run could differ slightly in either direction.
- The scene total is the sum of per-stage clock readings plus DspCore's total, so timer overhead (a few microseconds
  per stage) is included. `wall.total` is the independent whole-block time and agrees with the sum.
- One machine, one browser. Other desktop processes were running (CPU load 8 to 13 percent before each repetition).
- Browser timers have 5 microsecond resolution only when the page is cross-origin isolated, which the harness server
  ensures (COOP and COEP headers).

## FFT-only mode (Phase 51 step 0)

Times the forward FFT on its own, with no scene, so the first step of the shared-conversion design can be measured
before anything is built. Per 131072-sample block of 8 MS/s float (cf32) input it runs the rftk wasm spectrum pipeline
with pass-through settings (no mix, one unity tap, no decimation, Hann window, one frame per spectrum) at N = 4096, 8192,
10240 and 16384, plus a no-FFT baseline (a frame length no block can complete, so only convert, FIR and window fill run).

```
node scripts/sdr-probes/scene-bench/build.mjs
node scripts/sdr-probes/scene-bench/run.mjs --mode fft-only --rep 1     # headed Brave, writes fftonly1.json (about 1 minute)
node scripts/sdr-probes/scene-bench/run.mjs --mode fft-only --rep 2
node scripts/sdr-probes/scene-bench/run.mjs --mode fft-only --rep 3
node scripts/sdr-probes/scene-bench/summarise-fft.mjs                   # fft-only-result.json and fft-only-result.md
```

Reading the numbers:

- The kernel computes non-overlapping frames of N points (rustfft, which handles any N including 10240 = 2^11 x 5, so
  10240 is measured, not bracketed). If a build refuses 10240, the summary says "BRACKETED, NOT MEASURED" and reports 8192
  and 16384 instead.
- The design needs a frame every 8192 samples (16 per block). The summary divides each block's FFT cost by the frames the
  block emitted and multiplies by 16, so every size is reported at the design stride. The first table is that; the
  native (stride N) table is also given.
- "Net" is the block time minus the mean baseline block time, that is the FFT, window accumulation and dBFS conversion.
  "Gross" keeps convert and FIR in. The verdict uses the mean of the net figure at the design stride: at most 0.12 of
  real time means continue, above 0.20 means reassess, between is the design owner's call. p95, p99 and worst are shown
  as in the scene benchmark.
- The dBFS log10 per bin and the copy out are in the kernel's frame cost, so the figure is slightly above a bare FFT.
