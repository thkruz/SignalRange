/**
 * What is on the air around the Campaign 3 sandbox's simulated receiver: five broadcast-style FM stations of different
 * strengths in 88 to 108 MHz and the open-bench amateur bulletin on 146.55 MHz. Every station carries the same
 * bulletin recording at its own offset (no recordings of real broadcasts). Station names and PI codes are invented.
 * Three stations 400 kHz apart (96.9, 97.3 and 97.7 MHz) share one 1 MHz view, as neighbours do on a real dial (at
 * 2 MS/s an RTL-SDR shows about 1.7 MHz).
 *
 * Levels are at the antenna port. With the measured unit's relative gain calibration, the full scale at the 19.7 dB
 * step is about -60.6 dBm, so the strongest station sits near -15 dBFS there (the real 89.7 MHz station measured
 * -15.1 dBFS at that step) and starts to clip a few steps above 29.7 dB.
 */
import type { VirtualTransmitter } from './sim-scene';

/** Period of the amateur bulletin: speech, then carrier until the next repetition, seconds (open-bench schedule). */
export const BULLETIN_PERIOD_S = 18;

const broadcast = (
  id: string,
  mhz: number,
  levelDbm: number,
  offsetS: number,
  rds: { pi: number; ps: string; pty: number } | null,
  stereo: boolean,
  digitalSidebands = false
): VirtualTransmitter => ({
  id,
  frequencyHz: Math.round(mhz * 1e6),
  levelDbm,
  kind: stereo ? 'wfm-stereo' : 'wfm-mono',
  deviationHz: 75_000,
  programmeOffsetS: offsetS,
  ...(digitalSidebands ? { digitalSidebands: true } : {}),
  ...(rds ? { rds: { station: { pi: rds.pi, programmeService: rds.ps, programmeType: rds.pty, stereo }, injection: 0.03 } } : {}),
});

export const SANDBOX_SCENE: readonly VirtualTransmitter[] = [
  broadcast('fm-89.3', 89.3, -88, 2.1, { pi: 0x5a31, ps: 'LAKE 89', pty: 3 }, true, true),
  broadcast('fm-96.9', 96.9, -84, 7.4, null, false, true),
  broadcast('fm-97.3', 97.3, -75, 0.0, { pi: 0x6c12, ps: 'PINE 97', pty: 10 }, true, true),
  broadcast('fm-97.7', 97.7, -92, 11.3, { pi: 0x6c40, ps: 'RIDGE FM', pty: 5 }, true),
  broadcast('fm-103.5', 103.5, -101, 4.6, { pi: 0x7b07, ps: 'KESTREL', pty: 1 }, true),
  {
    id: 'pine-ridge-bulletin',
    frequencyHz: 146_550_000,
    levelDbm: -95,
    kind: 'nfm',
    deviationHz: 5000,
    programmeOffsetS: 0,
  },
];
