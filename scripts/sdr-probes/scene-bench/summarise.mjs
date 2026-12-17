// Builds result.json and result.md from rep1..rep3.json (browser) and node.json (comparison) in C:/code/tmp/scene-bench.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

const dir = 'C:/code/tmp/scene-bench';
const BLOCK_MS = 16.384;
const TARGET = 0.6;
const reps = [1, 2, 3].filter((i) => existsSync(`${dir}/rep${i}.json`)).map((i) => JSON.parse(readFileSync(`${dir}/rep${i}.json`, 'utf8')));
const node = existsSync(`${dir}/node.json`) ? JSON.parse(readFileSync(`${dir}/node.json`, 'utf8')) : null;
const loads = existsSync(`${dir}/load.json`) ? JSON.parse(readFileSync(`${dir}/load.json`, 'utf8')) : null;
const version = existsSync(`${dir}/version.txt`) ? readFileSync(`${dir}/version.txt`, 'utf8') : '';

const SUB = new Set(['dspcore.spectrum', 'dspcore.channel', 'dspcore.demod', 'dspcore.total', 'wall.total']);
const stat = (a) => {
  const s = Float64Array.from(a).sort();
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { mean: s.reduce((x, y) => x + y, 0) / s.length, p95: q(0.95), p99: q(0.99), max: s[s.length - 1], n: s.length };
};
const fr = (s) => ({ mean: s.mean / BLOCK_MS, p95: s.p95 / BLOCK_MS, p99: s.p99 / BLOCK_MS, max: s.max / BLOCK_MS });
// Per-block series for a result: today = dspcore.total; scene = dspcore.total + all stand-in stages
const series = (r, kind) => {
  const names = Object.keys(r.samples).filter((k) => !SUB.has(k));
  const n = r.samples['dspcore.total'].length;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    out[i] = r.samples['dspcore.total'][i];
    if (kind === 'scene25') out[i] -= i % 4 === 0 ? 0 : r.samples['dspcore.spectrum'][i];
    if (kind !== 'today') for (const k of names) out[i] += r.samples[k][i];
  }
  return out;
};
const modes = [
  ['(a) today, WFM: spectrum + 1 channel + demod', 'today-wfm', 'today'],
  ['(a) today, NFM: spectrum + 1 channel + demod', 'today-nfm', 'today'],
  ['(b) representative scene, spectrum every block', 'scene', 'scene'],
  ['(b) representative scene, spectrum at 25 % duty (derived)', 'scene', 'scene25'],
];
const find = (rep, m) => rep.results.find((r) => r.mode === m);
const f = (x) => x.toFixed(3);
const verdict = (v) => (v <= TARGET ? 'meets' : 'FAILS');
let md = `# Representative hybrid-scene benchmark (Phase 51 stage 2)\n\nBlock signal time ${BLOCK_MS} ms (131072 samples at 8 MS/s). Target: cost at most ${TARGET} of real time. Fractions are per-block cost / ${BLOCK_MS} ms.\n\n`;
md += `Browser: Brave ${version} (headed, dedicated worker, wasm-simd, cross-origin isolated). CPU: ${cpus()[0].model} (${cpus().length} logical). Date: ${new Date().toISOString().slice(0, 10)}. Blocks per run: ${reps[0].results[0].blocks} measured after warm-up.\n\n`;
const json = { date: new Date().toISOString(), cpu: cpus()[0].model, logicalCpus: cpus().length, browserVersion: version, blockMs: BLOCK_MS, target: TARGET, env: reps.map((r) => r.env), loadBeforeRep: loads, reps: [], node: null };

md += '## Headline per repetition (fraction of real time)\n\n| Case | Rep | mean | p95 | p99 | worst | mean vs 0.60 | p95 | p99 | worst |\n|---|---|---|---|---|---|---|---|---|---|\n';
const spread = {};
for (const [label, m, kind] of modes) {
  reps.forEach((rep, i) => {
    const s = fr(stat(series(find(rep, m), kind)));
    (spread[label] ??= []).push(s);
    md += `| ${label} | ${i + 1} | ${f(s.mean)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} | ${verdict(s.mean)} | ${verdict(s.p95)} | ${verdict(s.p99)} | ${verdict(s.max)} |\n`;
  });
}
md += '\n## Spread across repetitions (min to max)\n\n| Case | mean | p95 | p99 | worst |\n|---|---|---|---|---|\n';
for (const [label] of modes) {
  const r = spread[label];
  const rg = (k) => `${f(Math.min(...r.map((x) => x[k])))} to ${f(Math.max(...r.map((x) => x[k])))}`;
  md += `| ${label} | ${rg('mean')} | ${rg('p95')} | ${rg('p99')} | ${rg('max')} |\n`;
}
md += '\n## Per stage, all repetitions pooled (ms per block, then fraction of real time)\n\n';
const rawOut = {};
for (const [m, title] of [['today-wfm', 'Today, WFM'], ['today-nfm', 'Today, NFM'], ['scene', 'Representative scene']]) {
  const pooled = {};
  for (const rep of reps) for (const [k, v] of Object.entries(find(rep, m).samples)) (pooled[k] ??= []).push(...v);
  rawOut[m] = Object.fromEntries(Object.entries(pooled).map(([k, v]) => [k, stat(v)]));
  md += `### ${title}\n\n| Stage | mean ms | p95 ms | p99 ms | worst ms | mean | p95 | p99 | worst |\n|---|---|---|---|---|---|---|---|---|\n`;
  for (const [k, s] of Object.entries(rawOut[m])) {
    const x = fr(s);
    md += `| ${k} | ${f(s.mean)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} | ${f(x.mean)} | ${f(x.p95)} | ${f(x.p99)} | ${f(x.max)} |\n`;
  }
  md += '\nStage worst cases occur on different blocks, so they do not sum to the whole-scene worst case; the headline tables sum per block.\n\n';
}
// Stand-in ranking by mean
const sc = rawOut.scene;
const rank = Object.entries(sc).filter(([k]) => !SUB.has(k)).sort((a, b) => b[1].mean - a[1].mean).map(([k, s]) => `${k} ${f(s.mean / BLOCK_MS)}`);
md += `## Dominant stand-ins (mean fraction, largest first)\n\n${rank.join('; ')}.\n\n`;
if (node) {
  md += '## Node comparison (same code, single run, no browser)\n\n| Case | mean | p95 | p99 | worst |\n|---|---|---|---|---|\n';
  json.node = {};
  for (const [label, m, kind] of modes) {
    const r = node.results.find((x) => x.mode === m);
    const s = fr(stat(series(r, kind)));
    json.node[label] = s;
    md += `| ${label} | ${f(s.mean)} | ${f(s.p95)} | ${f(s.p99)} | ${f(s.max)} |\n`;
  }
  md += '\n';
}
md += `Measurement notes: Hard-real-time pacing is not applied; blocks are processed back to back, so the figures are processing cost, not a live-run result. The 0.005 transfer hop (Stage 0) is not included. Machine load samples before each repetition are in result.json (loadBeforeRep).\n`;
json.reps = reps.map((rep) => ({ rep: rep.rep, results: rep.results.map((r) => ({ mode: r.mode, blocks: r.blocks, sortedSamplesMs: Object.fromEntries(Object.entries(r.samples).map(([k, v]) => [k, Array.from(Float64Array.from(v).sort(), (x) => Math.round(x * 1000) / 1000)])) })) }));
json.pooledStageStats = rawOut;
json.headline = Object.fromEntries(Object.entries(spread));
writeFileSync(`${dir}/result.json`, JSON.stringify(json));
writeFileSync(`${dir}/result.md`, md);
console.log(md.split('\n').slice(0, 40).join('\n'));
