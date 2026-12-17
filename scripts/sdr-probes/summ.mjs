// Prints one line per run of a probe result file: node scripts/sdr-probes/summ.mjs <file.json>
import { readFileSync } from 'node:fs';
const j = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (j.error) console.log('ERROR', j.error);
for (const r of j.runs) {
  const f = r.firmware ?? {};
  const perMin = f.steadyOverruns === undefined ? '' : (f.steadyOverruns / (r.seconds / 60)).toFixed(2);
  console.log(`${r.label.padEnd(26)} ${r.seconds.toFixed(0).padStart(4)}s gap p50 ${r.gapMs.p50?.toFixed(2)} p99.9 ${r.gapMs.p999?.toFixed(2)} max ${r.gapMs.max.toFixed(1)} | startup ${f.startupOverruns} steady ${f.steadyOverruns} (${perMin}/min) longest ${f.longestShortfallBytes} diff ${f.m4MinusHost} | bad ${Object.entries(r.statuses).filter(([k]) => k !== 'ok').length} short ${r.short}${r.hop ? ` | dsp ${r.hop.dspFractionOfRealTime.toFixed(3)} maxOut ${r.hop.maxOutstanding}` : ''}${r.error ? ` ERR ${r.error}` : ''}`);
  for (const e of f.events ?? []) console.log(`     overrun at ${e.atS}s +${e.added} longest ${e.longestSoFar} | host gaps max ${e.gapsMaxMs} ms, dsp max ${e.dspMsMaxSinceLastEvent} ms, waiting ${e.outstanding}`);
}
