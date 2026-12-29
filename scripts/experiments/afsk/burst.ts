import { FmReceiverCore, prepareFmModulation } from '../../../src/ham/audio/fm-receiver-core';

export interface PointingFix {
  satId: number;
  az: number;
  el: number;
}

/** Build a single continuous-phase diagnostic burst at 48 kHz with no repeated data symbols. */
export function makeBurst(fixes: readonly PointingFix[], baud = 1200, mark = 6, space = 11) {
  // Frequencies in sixths of a turn per symbol preserve the six-state phase model.
  if (
    !Number.isInteger(baud) || baud < 1200 || baud > 6000 ||
    !Number.isInteger(mark) || !Number.isInteger(space) ||
    mark < 1 || space <= mark || space * baud > 18000
  ) {
    throw new RangeError('Invalid FSK profile');
  }
  if (fixes.length !== 40) throw new RangeError('Expected 40 pointing fixes');
  const training = Array.from({ length: 40 }, (_, i) => ((Math.imul(i + 71, 0x9e3779b1) >>> 9) ^ Math.imul(i * i, 73)) & 255);
  const stream = [...training];
  const payload: number[] = [];
  for (let seq = 0; seq < 40; seq++) {
    const sat = fixes[seq];
    const packet = [seq];
    for (const field of [sat.satId, Math.round(sat.az * 10), Math.round(sat.el * 10)]) packet.push(field >> 8, field & 255);
    let crc = 65535;
    for (const b of packet) {
      crc ^= b << 8;
      for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 32768 ? 0x1021 : 0)) & 65535;
    }
    packet.push(crc >> 8, crc & 255);
    stream.push(0xd3, 0x91, 0x7a, 0x4c, ...packet);
    payload.push(...packet);
  }
  stream.push(0x55, 0x55);
  const wave = new Float32Array(Math.ceil(stream.length * 8 * 48000 / baud));
  let angle = 0;
  const tone = (index: number) => stream[index >> 3] & (128 >> index % 8) ? mark : space;
  for (let i = 0; i < wave.length; i++) {
    const bit = Math.floor(i * baud / 48000);
    const first = Math.min(baud, (bit + 1) * 48000 - i * baud);
    angle += (Math.PI / 3) * (first * tone(bit) + (baud - first) * tone(bit + 1)) / 48000;
    wave[i] = Math.sin(angle);
  }
  const rx = new FmReceiverCore(prepareFmModulation(wave, 48000, 48000), { cn0DbHz: 90 }, { seed: 12 });
  const output = new Float32Array(wave.length + 480);
  rx.process(output);
  const peak = output.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  if (!Number.isFinite(peak) || peak === 0) throw Error('Invalid FM waveform');

  return {
    // Local decoder configuration. Only the training bytes go on air.
    receiverProfile: new Uint8Array([baud >> 8, baud & 255, mark, space, ...training]),
    training: new Uint8Array(training),
    expected: new Uint8Array(payload),
    pcm: Int16Array.from(output, (v, i) =>
      Math.round(((25000 * v) / peak) * Math.min(1, i / 100, (output.length - i - 1) / 100))
    ),
  };
}
