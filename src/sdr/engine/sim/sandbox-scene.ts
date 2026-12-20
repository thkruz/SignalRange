/**
 * What is on the air around the Campaign 3 sandbox's simulated receiver: five broadcast-style FM stations of different
 * strengths in 88 to 108 MHz and the open-bench amateur bulletin on 146.55 MHz. Every station carries the same
 * bulletin recording at its own offset (no recordings of real broadcasts). Station names and PI codes are invented.
 * Three stations 400 kHz apart (96.9, 97.3 and 97.7 MHz) share one 1 MHz view, as neighbours do on a real dial (at
 * 2 MS/s an RTL-SDR shows about 1.7 MHz).
 *
 * Programme formats (sim-programme-formats.ts): every broadcast station carries processed programme (pre-emphasis,
 * compression, peak limiting) of its own format, as real stations do: 97.3 and 103.5 MHz hot music (dense, near full
 * deviation: a broad flat-topped block on the display), 97.7 soft music, 89.3 classical-like (sparse, wide dynamics, so
 * a narrower, livelier trace) and 96.9 talk (the bulletin recording over a pad, mono). The 146.55 MHz bulletin is not broadcast.
 *
 * Every station carries the digital sideband look-alike (sim-tells-8: all eight real stations of blind trials 7 and 8 showed both
 * blocks, outer edge 199 to 201 kHz, the same width view to view; two of the five stations here had none).
 *
 * Levels are at the antenna port. With rftk's measured RTL-SDR Blog V3 calibration (2026-12-18, one unit, about
 * +/-2 dB), a tone of P dBm at gain label 19.7 reads P + 42.9 dBFS around 100 MHz, so the strongest station
 * (-58 dBm) sits near -15 dBFS there, where strong local FM stations read in real recordings, and the weakest FM
 * station (-84 dBm) is 26 dB lower. The three stations in the 1 MHz view start to clip near label 33.8 (1.7 % of
 * bytes on the rails) and reach about 28 % at 49.6, against about 25 % measured on one strong real station.
 * Before the calibration the anchor was assumed (-40.6 dBm at 0 dB) and the same stations were 17 dB lower
 * (-75 to -101 dBm; -95 dBm for the bulletin), which put the strongest at -32 dBFS at label 19.7 and never clipped.
 *
 * ANTENNA REBASE (phase 53, sandbox antenna levels). Until then the levels above were "at the antenna port" of the
 * sandbox's default bench. They are now ISOTROPIC levels: what an isotropic, matched, lossless antenna would deliver at the
 * receiver site, with the bench's antenna term (ham/rf/station-antenna-term.ts) added per station by the engine. Each
 * stored level is the old port level minus the term of the default bench (quarter-wave vertical for 146 MHz, 3 m RG-58, SMA
 * adapter), so the default setup shows the same levels as before to within 0.1 dB:
 *   station   old port level   default-bench term   stored (isotropic) level
 *   89.3 MHz  -71 dBm          -12.50 dB            -58.5 dBm
 *   96.9 MHz  -67 dBm          -11.10 dB            -55.9 dBm
 *   97.3 MHz  -58 dBm          -11.03 dB            -47.0 dBm
 *   97.7 MHz  -75 dBm          -10.95 dB            -64.1 dBm
 *   103.5 MHz -84 dBm          -9.86 dB             -74.1 dBm
 *   146.55    -78 dBm          -0.82 dB             -77.2 dBm
 * (The FM terms are mostly the 146 MHz antenna's mismatch at 97 MHz plus 3 dB for the stations' circular polarisation.)
 * test/sdr/sandbox-antenna-levels.test.ts pins both the table and the sum.
 *
 * LINK BUDGET (blind trial 3, giveaway 2a). The simulated stations stood 2.7 to 21.6 dB above the floor on a 977 Hz bin; the real
 * ones stood 14.9 to 31.4 dB. The isotropic level of each station is now the result of a link budget, not a number picked
 * from a table of dBFS: ERP of the transmitter, distance, free-space loss and an excess loss for terrain and clutter
 * (everything between a free-space path and a real one in a valley with a ridge):
 *
 *   level = ERP[dBm] - (32.44 + 20 log10 f[MHz] + 20 log10 d[km]) - excess
 *
 *   station   format   ERP     distance   free space   excess   isotropic level   expected height on the display
 *   89.3 MHz  classical 10 kW   22 km     98.3 dB      5.6 dB   -33.9 dBm         about 18 dB (narrow, lively trace)
 *   96.9 MHz  talk      6 kW    15 km     95.7 dB      9.6 dB   -37.5 dBm         about 24 dB
 *   97.3 MHz  hot       25 kW   20 km     98.2 dB      9.2 dB   -33.4 dBm         about 31 dB (the local giant; overloads at high gain)
 *   97.7 MHz  soft      3 kW    30 km     101.8 dB     11.5 dB  -48.5 dBm         about 14 dB
 *   103.5 MHz hot       1 kW    45 km     105.8 dB     15.0 dB  -60.8 dBm         about 8 dB (weak, near the floor)
 *   146.55    NFM       (amateur bulletin, a few watts nearby, kept as it was)
 *
 * The earlier table stored -47.0 / -55.9 / -58.5 / -64.1 / -74.1 dBm for 97.3 / 96.9 / 89.3 / 97.7 / 103.5. The strongest
 * real station of the trial read -17.7 dBFS at label 3.7, which the old 97.3 (-31 dBFS there) could not match. The default-bench
 * terms in the table above are unchanged (the antenna chain is the same).
 *
 * Bearings are invented and fixed (a ridge to the north east, the lake to the south west); broadcast polarisation is
 * 'circular' (mixed horizontal and vertical, so a linear antenna loses 3 dB), the amateur bulletin is vertical.
 */
import type { ProgrammeFormat } from './sim-programme-formats';
import type { VirtualTransmitter } from './sim-scene';

/** Period of the amateur bulletin: speech, then carrier until the next repetition, seconds (open-bench schedule). */
export const BULLETIN_PERIOD_S = 18;

/** Isotropic level at the receiver site, dBm, from a link budget (see the table above): ERP in kW, distance in km, excess loss in dB. */
const linkBudgetDbm = (mhz: number, erpKw: number, km: number, excessDb: number): number => {
  const erpDbm = 10 * Math.log10(erpKw * 1e6);
  const fspl = 32.44 + 20 * Math.log10(mhz) + 20 * Math.log10(km);

  return Math.round((erpDbm - fspl - excessDb) * 10) / 10;
};

const broadcast = (
  id: string,
  mhz: number,
  levelDbm: number,
  offsetS: number,
  rds: { pi: number; ps: string; pty: number } | null,
  stereo: boolean,
  azDeg: number,
  programme: ProgrammeFormat,
  sidebandDbc: { lower: number; upper: number } | null = null,
  rdsInjection = 0.03
): VirtualTransmitter => ({
  id,
  frequencyHz: Math.round(mhz * 1e6),
  levelDbm,
  bearing: { azDeg, elDeg: 1 },
  polarization: 'circular',
  kind: stereo ? 'wfm-stereo' : 'wfm-mono',
  deviationHz: 75_000,
  programme,
  programmeOffsetS: offsetS,
  ...(sidebandDbc ? { digitalSidebands: true, sidebandDbc } : {}),
  ...(rds ? { rds: { station: { pi: rds.pi, programmeService: rds.ps, programmeType: rds.pty, stereo }, injection: rdsInjection } } : {}),
});

export const SANDBOX_SCENE: readonly VirtualTransmitter[] = [
  broadcast('fm-89.3', 89.3, linkBudgetDbm(89.3, 10, 22, 5.6), 2.1, { pi: 0x5a31, ps: 'LAKE 89', pty: 3 }, true, 215, 'classical', { lower: -21, upper: -19 }, 0.024),
  broadcast('fm-96.9', 96.9, linkBudgetDbm(96.9, 6, 15, 9.6), 7.4, { pi: 0x6c2b, ps: 'NEWS 969', pty: 1 }, true, 300, 'talk', { lower: -19, upper: -21 }, 0.028),
  broadcast('fm-97.3', 97.3, linkBudgetDbm(97.3, 25, 20, 9.2), 0.0, { pi: 0x6c12, ps: 'PINE 97', pty: 10 }, true, 40, 'music-hot', { lower: -14.5, upper: -15.5 }, 0.03),
  broadcast('fm-97.7', 97.7, linkBudgetDbm(97.7, 3, 30, 11.5), 11.3, { pi: 0x6c40, ps: 'RIDGE FM', pty: 5 }, true, 85, 'music-soft', { lower: -20, upper: -19 }, 0.021),
  broadcast('fm-103.5', 103.5, linkBudgetDbm(103.5, 1, 45, 15), 4.6, { pi: 0x7b07, ps: 'KESTREL', pty: 1 }, true, 130, 'music-hot', { lower: -19.5, upper: -20.5 }, 0.027),
  {
    id: 'pine-ridge-bulletin',
    frequencyHz: 146_550_000,
    levelDbm: -77.2,
    bearing: { azDeg: 120, elDeg: 2 },
    polarization: 'vertical',
    kind: 'nfm',
    deviationHz: 5000,
    programmeOffsetS: 0,
  },
];
