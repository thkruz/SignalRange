/**
 * @file station-record - Receiver readings the player takes on purpose (`rx.record`)
 * @description Logs what the receiver shows right now (noise rise, and the signal-to-noise of one
 * emitter) together with the settings and devices that were active, so a scenario can compare a
 * before-and-after reading under the same conditions. Where the receive engine is the receiver, the reading is the
 * engine's: the station's own list of transmissions does not hold everything that is on the air there.
 */

import type { HamMeasurement, RadioSettings } from '../ham-types';
import { type ActionResult, done, refuse, type StationCore } from './station-core';
import { receiverNoise } from './station-rx';

/** What a reading taken from the receive engine is logged as: the "dB above noise" the program shows */
export const ABOVE_NOISE = 'above-noise';

function recordEngine(core: StationCore, deviceId: string, radio: RadioSettings): ActionResult {
  const reading = core.receiveEngine?.(deviceId);
  if (!reading) return refuse('The receiver is not running yet. Try again in a moment.', 'not-running');
  if (reading.levelDbfs === null || reading.noiseDbfs === null) return refuse('The receiver is still measuring the noise. Try again in a moment.', 'measuring');
  const tunedMHz = reading.tunedHz / 1e6;
  const antennaId = core.path(deviceId, tunedMHz).antennaDeviceId;
  const ant = antennaId ? core.inService(antennaId)?.antenna : undefined;
  const context: Record<string, string | number | boolean> = { tunedMHz, filterHz: radio.filterHz, mode: radio.mode };
  if (ant) context.orientation = ant.orientation;
  if (ant?.place) context.place = ant.place;
  if (ant?.kind === 'adjustable-dipole') [context.armACm, context.armBCm] = ant.elementLengthsM.map((m) => Math.round(m * 1000) / 10);
  const value = Math.max(0, Math.round(reading.levelDbfs - reading.noiseDbfs));
  core.log.measurement({
    tS: core.state.nowS,
    revision: core.state.revision,
    instrument: 'receiver',
    underLoad: false,
    quantity: ABOVE_NOISE,
    value,
    unit: 'dB',
    placement: { receiver: deviceId },
    context,
  } as Omit<HamMeasurement, 'id'>);

  return done(`Recorded: ${tunedMHz.toFixed(3)} MHz, ${value} dB above noise.`);
}

export function recordReceiver(core: StationCore, deviceId: string, emitterId?: string): ActionResult {
  const d = core.state.devices[deviceId];
  if (!d?.radio || d.removed) return refuse('That device has no receiver to read.', 'no-receiver');
  if (!core.energized(deviceId)) return refuse('Power the receiver on first.', 'no-power');
  if (core.receiveEngine && d.kind === 'sdr') return recordEngine(core, deviceId, d.radio);
  const noise = receiverNoise(core, deviceId);
  if (!noise) return refuse('That device has no receiver to read.', 'no-receiver');
  const path = core.path(deviceId, core.rxFreqMHz(deviceId));
  const ant = path.antennaDeviceId ? core.inService(path.antennaDeviceId)?.antenna : undefined;
  const context: Record<string, string | number | boolean> = {
    vfoMHz: d.radio.vfoMHz,
    filterHz: d.radio.filterHz,
    mode: d.radio.mode,
    rfGainDb: d.radio.rfGainDb,
    azDeg: Math.round(ant?.azDeg ?? 0),
    orientation: ant?.orientation ?? 'vertical',
  };
  if (ant?.kind === 'adjustable-dipole') {
    const resonance = 143 / (ant.elementLengthsM[0] + ant.elementLengthsM[1]);
    context.inBand = Math.abs(resonance - d.radio.vfoMHz) <= 1.5;
  }
  for (const [id, on] of Object.entries(noise.rfiOn)) context[`on:${id}`] = on;
  for (const dev of Object.values(core.state.devices)) {
    if ((dev.kind === 'charger' || dev.kind === 'noise-source') && !(`on:${dev.id}` in context)) context[`on:${dev.id}`] = Boolean(core.inService(dev.id)?.powered);
  }
  const base = { tS: core.state.nowS, revision: core.state.revision, instrument: 'receiver' as const, underLoad: false, context };
  const rise = core.log.measurement({ ...base, quantity: 'noise-rise', value: Math.round(noise.riseDb * 10) / 10, unit: 'dB', placement: { receiver: deviceId } } as Omit<
    HamMeasurement,
    'id'
  >);
  let text = `Noise ${rise.value.toFixed(1)} dB above the receiver floor.`;
  if (emitterId) {
    const hit = core.state.latest[deviceId]?.find((r) => r.emissionId === emitterId || r.emissionId.startsWith(`${emitterId}#`));
    if (!hit) return refuse(`No signal from ${emitterId} reaches this receiver right now.`, 'no-signal');
    const snr = core.log.measurement({
      ...base,
      quantity: 'signal-snr',
      value: Math.round(hit.snrDb * 10) / 10,
      unit: 'dB',
      placement: { receiver: deviceId, emitter: emitterId },
      context: { ...context, intelligibility: Math.round(hit.intelligibility * 100) / 100 },
    } as Omit<HamMeasurement, 'id'>);
    text += ` ${emitterId}: ${snr.value.toFixed(1)} dB signal-to-noise.`;
  }

  return done(text);
}
