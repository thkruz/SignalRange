/**
 * The simulated wideband receiver (a HackRF One stand-in), driven by the receiver engine as the WebUSB driver is.
 *
 * The scene and the clocked streaming are simulated-rtlsdr.ts; the front end is rftk's HackRF One profile (provisional,
 * from published documents, no unit measured). Its documented behavior that the player meets: two gain controls (LNA in
 * 8 dB steps, VGA in 2 dB steps), a wide span, a center spike, a mirror image, clipping, and a crystal that is off by
 * much more than the dongle's. The RF amplifier and the antenna power stay off and have no control. Receive only.
 *
 * Bytes are signed (cs8), the profile's unsigned output with the top bit flipped.
 */

import { RADIO_NAMES } from '@app/ham/radio-names';
import { HACKRF_ONE_ESTIMATES, HACKRF_ONE_LNA_STEPS_DB, HACKRF_ONE_VGA_STEPS_DB, hackrfOneProfile } from '@klgs/equipment/receivers/hackrf-one';
import type { IqFrame } from '@rftk/dsp-types';
import { ReceiverFrontend } from '@rftk/rx-frontend';
import { FastRxFrontend } from './fast-frontend';
import { SCENE_FULL_SCALE_DBM } from './sim-scene';
import { type SimulatedRtlsdrOptions, SimulatedRtlsdrSource } from './simulated-rtlsdr';

export const SIM_HACKRF_LABEL = `Simulated ${RADIO_NAMES['hackrf-one'].short}`;
/** What the player would read on a steady carrier before correcting it, ppm */
export const SIM_HACKRF_CLOCK_PPM: number = HACKRF_ONE_ESTIMATES.clockOffsetPpm.value;

export interface SimulatedHackrfOptions extends Omit<SimulatedRtlsdrOptions, 'tunerGainDb' | 'makeFrontend' | 'clip'> {
  lnaDb?: number;
  vgaDb?: number;
}

const nearest = (steps: readonly number[], v: number): number => steps.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), steps[0] ?? 0);

export class SimulatedHackrfSource extends SimulatedRtlsdrSource {
  private lna_: number;
  private builds_ = 0;
  private readonly seed_: number;
  private readonly exact_: boolean;

  constructor(options: SimulatedHackrfOptions) {
    const lna = nearest(HACKRF_ONE_LNA_STEPS_DB, options.lnaDb ?? 16);
    super({
      ...options,
      tunerGainDb: nearest(HACKRF_ONE_VGA_STEPS_DB, options.vgaDb ?? 16),
      makeFrontend: (rate, centre, vga) => makeHackrfFrontend(rate, centre, lna, vga, options.seed, options.exact),
    });
    this.lna_ = lna;
    this.seed_ = options.seed;
    this.exact_ = options.exact === true;
  }

  get lnaDb(): number {
    return this.lna_;
  }

  get vgaDb(): number {
    return this.frontend_.gainDb;
  }

  override get info(): SimulatedRtlsdrSource['info'] {
    const base = super.info;

    return {
      ...base,
      format: 'cs8',
      label: SIM_HACKRF_LABEL,
      hardware: { lnaGainDb: this.lna_, vgaGainDb: this.vgaDb, ampOn: false, simulated: true, biasTeeObserved: 'off', biasTeeForcedOff: 'not-needed' },
      provenance: { kind: 'synthetic', meta: { model: 'hackrf-one', profile: 'hackrf-one' } },
    } as unknown as SimulatedRtlsdrSource['info'];
  }

  override renderBlock(): IqFrame {
    const frame = super.renderBlock();
    const bytes = frame.data as Uint8Array;
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = (bytes[i] as number) ^ 0x80;
    }

    return { ...frame, data: new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length) };
  }

  override async retune(centerFrequencyHz: number): Promise<void> {
    // The levels and the RF path depend on the frequency: the profile is rebuilt
    this.rebuild_(centerFrequencyHz, this.lna_, this.vgaDb);
    await super.retune(centerFrequencyHz);
  }

  override async setGain(g: { tunerGainDb?: number | 'auto'; lnaGainDb?: number; vgaGainDb?: number }): Promise<void> {
    const lna = nearest(HACKRF_ONE_LNA_STEPS_DB, g.lnaGainDb ?? this.lna_);
    const vga = nearest(HACKRF_ONE_VGA_STEPS_DB, g.vgaGainDb ?? this.vgaDb);
    if (lna !== this.lna_) {
      this.lna_ = lna;
      this.rebuild_(this.centre_, lna, vga);
    }
    await super.setGain({ tunerGainDb: vga });
  }

  private rebuild_(centreHz: number, lna: number, vga: number): void {
    // A new noise seed each time, so a rebuilt front end does not replay the noise from the start
    this.builds_++;
    this.frontend_ = makeHackrfFrontend(this.rate_, centreHz, lna, vga, this.seed_ + 104_729 * this.builds_, this.exact_);
  }
}

function makeHackrfFrontend(sampleRateHz: number, centreHz: number, lnaDb: number, vgaDb: number, seed: number, exact = false): ReceiverFrontend {
  // The reference computation (rftk's own loop) is kept for the equivalence test
  const Frontend = exact ? ReceiverFrontend : FastRxFrontend;

  return new Frontend({
    profile: hackrfOneProfile({ centreHz, sampleRateHz, ampOn: false, lnaDb }),
    sampleRateHz,
    centreHz,
    gainDb: vgaDb,
    seed,
    clip: 'broadband',
    reference: { kind: 'dbm', fullScaleDbm: SCENE_FULL_SCALE_DBM },
  });
}
