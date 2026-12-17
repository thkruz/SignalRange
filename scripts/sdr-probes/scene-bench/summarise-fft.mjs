// Builds fft-only-result.json and fft-only-result.md from fftonly1..3.json in C:/code/tmp/scene-bench (run.mjs --mode fft-only).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

const dir = 'C:/code/tmp/scene-bench';
const BLOCK_MS = 16.384;
const SAMPLES = 131072;
const LIMIT_OK = 0.12;
const LIMIT_REASSESS = 0.2;
const reps = [1, 2, 3].filter((i) => existsSync(`${dir}/fftonly${i}.json`)).map((i) => JSON.parse(readFileSync(`${dir}/fftonly${i}.json`, 'utf8')));
if (reps.length === 0) throw new Error(`no fftonly*.json in ${dir}; run run.mjs --mode fft-only first`);
const version = existsSync(`${dir}/version.txt`) ? readFileSync(`${dir}/version.txt`, 'utf8') : '';
const results = reps.map((r) => r.results[0]);
const stride = results[0].designStride;
const framesAtStride = SAMPLES / stride;

const pool = (key, field) => results.flatMap((r) => r[field][key] ?? []);
const stat = (a) => {
  const s = Float64Array.from(a).sort();
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { mean: s.reduce((x, y) => x + y, 0) / s.length, p95: q(0.95), p99: q(0.99), max: s[s.length - 1], n: s.length };
};
const fr = (s) => ({ mean: s.mean / BLOCK_MS, p95: s.p95 / BLOCK_MS, p99: s.p99 / BLOCK_MS, max: s.max / BLOCK_MS });
const f = (x) => x.toFixed(4);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const baseline = pool('baseline', 'samples');
const baseMean = mean(baseline);
const sizes = [...new Set(results.flatMap((r) => r.sizes))].sort((a, b) => a - b);
const unsupported = Object.assign({}, ...results.map((r) => r.unsupported));
const cases = {};
for (const n of sizes) {
  const ms = pool(`fft${n}`, 'samples');
  const frames = pool(`fft${n}`, 'frames');
  if (ms.length === 0) continue;
  const net = ms.map((x) => Math.max(0, x - baseMean));
  // Scale each block to the design stride: net cost per emitted frame times frames per block at that stride
  const scaledNet = net.map((x, i) => (frames[i] > 0 ? (x / frames[i]) * framesAtStride : 0));
  const scaledGross = ms.map((x, i) => (frames[i] > 0 ? (x / frames[i]) * framesAtStride : 0));
  const meanFrames = mean(frames);
  cases[n] = {
    meanFramesPerBlock: meanFrames,
    native: fr(stat(net)),
    nativeGross: fr(stat(ms)),
    atDesignStride: fr(stat(scaledNet)),
    atDesignStrideGross: fr(stat(scaledGross)),
    perFrameUs: ((mean(net) / meanFrames) * 1000),
  };
}

let verdict;
const c10 = cases[10240];
const verdictFor = (lo, hi) => (hi <= LIMIT_OK ? `CONTINUE (at most ${LIMIT_OK})` : lo > LIMIT_REASSESS ? `REASSESS (above ${LIMIT_REASSESS})` : lo <= LIMIT_OK && hi > LIMIT_OK ? `INCONCLUSIVE (range straddles ${LIMIT_OK})` : `BETWEEN the thresholds (above ${LIMIT_OK}, at most ${LIMIT_REASSESS}): design owner decides`);
if (c10) {
  const m = c10.atDesignStride.mean;
  verdict = `10240-point FFT measured directly, ${f(m)} of real time at stride ${stride} (mean, FFT net of the no-FFT baseline; ${f(c10.atDesignStrideGross.mean)} gross) -> ${m <= LIMIT_OK ? `CONTINUE (at most ${LIMIT_OK})` : m > LIMIT_REASSESS ? `REASSESS (above ${LIMIT_REASSESS})` : `BETWEEN the thresholds (above ${LIMIT_OK}, at most ${LIMIT_REASSESS})`}.`;
} else if (cases[8192] && cases[16384]) {
  const lo = cases[8192].atDesignStride.mean;
  const hi = cases[16384].atDesignStride.mean;
  verdict = `10240 is BRACKETED, NOT MEASURED (kernel refused it: ${unsupported.fft10240 ?? 'not run'}). 8192 gives ${f(lo)} and 16384 gives ${f(hi)} of real time at stride ${stride} (mean, net) -> ${verdictFor(lo, hi)}.`;
} else verdict = '10240 not measured and no bracket available.';

let md = `# FFT-only benchmark (Phase 51 stage 0)\n\nBlocks of ${SAMPLES} cf32 samples at 8 MS/s (${BLOCK_MS} ms of signal). Pipeline: rftk wasm, no mix, one unity tap, decimation 1, Hann window, one frame per spectrum, non-overlapping frames of N points. Fractions are cost / ${BLOCK_MS} ms.\n\n`;
md += `Browser: Brave ${version} (headed, dedicated worker, wasm-simd, cross-origin isolated). CPU: ${cpus()[0].model}. Date: ${new Date().toISOString().slice(0, 10)}. Repetitions: ${reps.length}, ${results[0].blocks} measured blocks per case each.\n\n`;
md += `**Verdict: ${verdict}**\n\nThresholds: continue at most ${LIMIT_OK}, reassess above ${LIMIT_REASSESS} (mean fraction of real time).\n\n`;
md += `No-FFT baseline (convert, unity FIR, window fill, no frame completes): mean ${baseMean.toFixed(3)} ms = ${f(baseMean / BLOCK_MS)}. It is subtracted from each case to give the FFT net figures.\n\n`;
if (Object.keys(unsupported).length) md += `Refused by the kernel: ${Object.entries(unsupported).map(([k, v]) => `${k} (${v})`).join('; ')}.\n\n`;
const table = (title, key) => {
  let t = `## ${title}\n\n| N | frames per block | mean | p95 | p99 | worst |\n|---|---|---|---|---|---|\n`;
  for (const n of Object.keys(cases)) {
    const c = cases[n];
    const s = c[key];
    t += `| ${n} | ${c.meanFramesPerBlock.toFixed(2)} | ${f(s.mean)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} |\n`;
  }
  return `${t}\n`;
};
md += table(`FFT net, scaled to stride ${stride} (${framesAtStride} frames per block), fraction of real time`, 'atDesignStride');
md += table(`Same, gross (includes convert, FIR and window fill)`, 'atDesignStrideGross');
md += table('FFT net, native non-overlapping frames (stride N), fraction of real time', 'native');
md += `Per-frame FFT cost (net, mean, microseconds): ${Object.keys(cases).map((n) => `${n}: ${cases[n].perFrameUs.toFixed(1)}`).join('; ')}.\n\n`;
md += `Scaling: the kernel only does non-overlapping frames (stride N). A block holds ${SAMPLES}/N frames natively (12.8 on average for N = 10240). The design's stride ${stride} needs ${framesAtStride} frames per block, so each block's net cost is divided by its emitted frame count and multiplied by ${framesAtStride}. This assumes the per-frame cost does not depend on frame overlap, which holds for an FFT; it omits only the extra window-fill work for overlapping frames (about one multiply per sample per frame, small against the FFT) and the f64 accumulation and log10 over N bins that the kernel does per averaged frame (included here, so slightly pessimistic).\n\nLimits: back-to-back blocks at sustained clocks; one machine, one browser; the spectrum frame post-processing (dBFS log10 per bin, copy out) is part of the measured cost and a bare forward FFT would be cheaper. Block-transfer hop and any later stages are not included.\n`;
const json = { date: new Date().toISOString(), cpu: cpus()[0].model, browserVersion: version, blockMs: BLOCK_MS, limits: { ok: LIMIT_OK, reassess: LIMIT_REASSESS }, designStride: stride, baselineMs: baseMean, unsupported, cases, verdict };
writeFileSync(`${dir}/fft-only-result.json`, JSON.stringify(json));
writeFileSync(`${dir}/fft-only-result.md`, md);
console.log(md);
