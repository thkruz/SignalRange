/**
 * What each unit shows for a given state. Field names are the simulation's own.
 * Defaults are the VT-01 station values. lamps: '' | color | 'color blink'. pose: switches 0/1, knobs in degrees clockwise.
 * draw: the picture on a display, laid out like the display of the real product. Canvas scale is 10 px per mm.
 */

import { BAD, BLUE_LCD, characters, clamp, DIM, dot, fill, GREEN_LCD, INK, minus, noise, OK, sevenSegment, stationClock, text, today, utc, WARN } from './draw';
import { SUPPORT } from './support-behaviors';
import { type UnitBehavior, unit } from './unit-behavior';

const txModem = unit({
  defaults: {
    modem_number: 1,
    isPowered: true,
    isTransmitting: true,
    isTransmittingSwitchUp: true,
    isLoopback: false,
    isFaulted: false,
    ifSignal: { frequency: 1057e6, bandwidth: 36e6, power: -7, modulation: 'QPSK', fec: '3/4' },
  },
  lamps: (s) =>
    s.isPowered
      ? {
          power: 'green',
          transmit: s.isTransmitting && 'green',
          major: s.isFaulted && 'red',
          fault: s.isFaulted && 'red',
          test: s.isLoopback && 'amber',
          remote: 'green',
          event: 'amber',
        }
      : {},
  pose: (s) => ({ power: s.isPowered }),
  draw(c, w, h, s) {
    characters(c, w, h, 2, 16, ['TX FREQUENCY  ↑', `${(s.ifSignal.frequency / 1e6).toFixed(4)} MHz`], GREEN_LCD);
  },
});

const rxModem = unit({
  // One quad demodulator holds the station's four receivers, A to D
  defaults: {
    isPowered: true,
    receivers: [
      { modemNumber: 1, hasCarrier: true, hasLock: true },
      { modemNumber: 2, hasCarrier: true, hasLock: true },
      { modemNumber: 3, hasCarrier: true, hasLock: false },
      { modemNumber: 4, hasCarrier: false, hasLock: false },
    ],
  },
  lamps: (s) =>
    s.isPowered
      ? {
          unit: 'green',
          event: 'amber',
          link: 'green',
          speed: 'green',
          ...Object.fromEntries(s.receivers.map((r, i) => [`rx_${'abcd'[i]}`, r.hasLock ? 'green' : r.hasCarrier && 'green blink'])),
        }
      : {},
  pose: (s) => ({ power: s.isPowered }),
});

const linkEncryptor = unit({
  defaults: {
    algorithm: 'AES-256-GCM',
    txMode: 'ACTIVE',
    rxMode: 'ACTIVE',
    key: { id: 'TM1-A', validDays: 30 } as { id: string; validDays: number } | null,
    isRotationDue: false,
    isFarEndKeyDifferent: false,
    zeroizedAtMs: null,
    isPowered: true,
  },
  lamps: (s) => (s.isPowered ? { alarm: (!s.key || s.isFarEndKeyDifferent) && 'red blink' } : {}),
  draw(c, w, h, s) {
    const secure = s.key && s.txMode === 'ACTIVE' && !s.isFarEndKeyDifferent;
    characters(
      c,
      w,
      h,
      2,
      20,
      [secure ? 'SECURE   AES-256' : s.key ? 'KEY MISMATCH' : 'NO KEY - STOPPED', s.key ? `KEY ${s.key.id}  ${s.key.validDays} DAYS` : 'LOAD A KEY'],
      GREEN_LCD
    );
  },
});

const agc = unit({
  defaults: { isPowered: true, isBypassed: false, targetLevel: -30, currentGain: 10, inputPower: -40, outputPower: -30, maxGain: 10, minGain: -100 },
  lamps: (s) => (s.isPowered ? { psu_1: 'green', psu_2: 'green' } : {}),
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#0c1218');
    fill(c, 0, 0, w, 74, '#1b2833');
    text(c, 'KA-120   L-band AGC', 24, 52, 42);
    text(c, 'Power supplies OK', w - 70, 52, 38, DIM, 'right', 500);
    dot(c, w - 38, 38, 13, OK);
    const cw = (w - 20) / 6;
    for (let i = 0; i < 6; i++) {
      const x = 20 + i * cw;
      fill(c, x, 92, cw - 14, h - 106, i < 4 ? '#17222c' : '#10171d');
      text(c, `Module ${i + 1}`, x + 16, 134, 34, i < 4 ? INK : '#4a5860', 'left', 500);
      if (i > 3) {
        text(c, 'Empty', x + 16, 220, 40, '#4a5860', 'left', 500);
        continue;
      }
      const used = i < 2;
      dot(c, x + cw - 40, 122, 11, used ? (s.isBypassed ? WARN : OK) : '#4a5860');
      text(c, used ? `${minus(s.outputPower - i * 0.2)}` : 'No input', x + 16, 212, used ? 66 : 40, used ? INK : DIM);
      if (used) text(c, 'dBm out', x + cw - 26, 212, 28, DIM, 'right', 500);
      text(c, used ? `In ${minus(s.inputPower - i * 1.4)} dBm` : 'Gain held', x + 16, 270, 32, DIM, 'left', 500);
      text(c, used ? `Gain ${minus(s.currentGain + i * 1.2)} dB` : `Gain ${minus(0)} dB`, x + 16, 318, 32, DIM, 'left', 500);
      fill(c, x + 16, 336, cw - 46, 12, '#2a3a45');
      if (used) fill(c, x + 16, 336, (cw - 46) * clamp((s.outputPower + 70) / 70, 0, 1), 12, s.isBypassed ? WARN : OK);
    }
  },
});

const gpsdo = unit({
  live: true,
  defaults: {
    isPowered: true,
    isLocked: true,
    warmupTimeRemaining: 0,
    temperature: 70,
    gnssSignalPresent: true,
    isGnssSwitchUp: true,
    isGnssAcquiringLock: false,
    satelliteCount: 8,
    constellation: 'GPS',
    lockDuration: 7200,
    frequencyAccuracy: 2e-11,
    allanDeviation: 1e-11,
    phaseNoise: -110,
    isInHoldover: false,
    holdoverDuration: 0,
  },
  lamps: (s) =>
    s.isPowered
      ? {
          antenna: s.gnssSignalPresent && 'green',
          surveyed: s.isLocked && 'green',
          alarm: !s.gnssSignalPresent && 'red',
          time: 'green',
          stable: s.isLocked && 'green',
          locked: s.isLocked ? 'green' : s.isGnssAcquiringLock && 'green blink',
          holdover: s.isInHoldover && 'amber',
        }
      : {},
  draw(c, w, h) {
    const at = stationClock.ms / 1000;
    const two = (n: number): string => String(Math.floor(n)).padStart(2, '0');
    sevenSegment(c, w, h, two((at / 3600) % 24) + two((at / 60) % 60) + two(at % 60), '#47ff5e', '#0d1a0e', [1, 3]);
  },
});

const hpa = unit({
  defaults: {
    isPowered: true,
    p1db: 60,
    isAlcEnabled: true,
    backOff: 10,
    outputPower: 50,
    isOverdriven: false,
    imdLevel: -30,
    temperature: 45,
    isHpaEnabled: true,
    isHpaSwitchEnabled: true,
    gain: 44,
  },
  running: (s) => s.isPowered,
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#1a1d21');
    // faults
    fill(c, 8, 8, 430, h - 16, '#262b31');
    text(c, 'FAULTS', 24, 44, 32);
    (
      [
        ['Summary', s.isOverdriven],
        ['DC voltage', false],
        ['Temperature', s.temperature > 70],
        ['DC current', false],
        ['Power supply', false],
      ] as [string, boolean][]
    ).forEach(([k, bad], i) => {
      dot(c, 38, 72 + i * 37, 10, bad ? BAD : OK);
      text(c, k, 64, 82 + i * 37, 30, INK, 'left', 500);
    });
    // signal path
    fill(c, 450, 8, 1130, h - 16, '#dfe3e6');
    const D = '#1c2024';
    text(c, 'RF Signal Path', 474, 44, 32, D);
    text(c, 'Model KP-1000C   S/N 26-0012', 1556, 44, 28, '#4b5258', 'right', 500);
    c.strokeStyle = D;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(610, 112);
    c.lineTo(1400, 112);
    c.stroke();
    text(c, 'Input', 474, 122, 30, D, 'left', 500);
    text(c, 'Output', 1418, 122, 30, D, 'left', 500);
    c.beginPath();
    c.moveTo(940, 66);
    c.lineTo(940, 158);
    c.lineTo(1040, 112);
    c.closePath();
    c.fillStyle = s.isHpaEnabled ? '#23a455' : '#8b9298';
    c.fill();
    c.stroke();
    text(c, 'Unit 1', 1056, 84, 28, D, 'left', 500);
    text(c, 'Attenuation', 474, 202, 28, '#4b5258', 'left', 500);
    text(c, `${s.backOff.toFixed(1)} dB`, 660, 204, 40, D);
    text(c, 'RF power', 1000, 202, 28, '#4b5258', 'left', 500);
    text(c, s.isHpaEnabled ? `${minus(s.outputPower)} dBm` : 'Muted', 1140, 206, 52, s.isOverdriven ? '#b3170d' : D);
    text(c, `Base plate ${s.temperature.toFixed(0)} °C`, 474, 236, 24, '#4b5258', 'left', 500);
    // menu
    ['Status', 'Settings', 'Redundancy', 'Options', 'Communication', 'Fault setup', 'N+1', 'Info'].forEach((label, i) => {
      const [x, y] = [1594 + (i % 4) * 202, 10 + Math.floor(i / 4) * 118];
      fill(c, x, y, 194, 110, '#38414a');
      text(c, label, x + 97, y + 64, 27, INK, 'center', 500);
    });
    (
      [
        ['Attn.', `${s.backOff.toFixed(1)} dB`, null],
        ['TX', s.isHpaEnabled ? 'On' : 'Muted', s.isHpaEnabled ? OK : WARN],
      ] as [string, string, string | null][]
    ).forEach(([k, v, lamp], i) => {
      const y = 10 + i * 118;
      fill(c, 2404, y, 206, 110, '#38414a');
      text(c, k, 2420, y + 46, 30, DIM);
      text(c, v, 2420, y + 90, 38);
      if (lamp) dot(c, 2580, y + 34, 13, lamp);
    });
  },
});
const hpaPower = unit({
  defaults: { isPowered: true },
  lamps: (s) =>
    s.isPowered
      ? Object.fromEntries(
          [1, 2, 3, 4].flatMap((n) => [
            [`ac_${n}`, 'green'],
            [`dc_${n}`, 'green'],
          ])
        )
      : {},
});

const MODES: Readonly<Record<string, string>> = { stow: 'STOW', maint: 'STANDBY', manual: 'MANUAL', program: 'TRACK', step: 'STEP TRACK' };
const acu = unit({
  defaults: {
    isPowered: true,
    mode: 'program',
    azimuth: 143.3,
    elevation: 31.8,
    polarization: 0,
    targetAzimuth: 143.3,
    targetElevation: 31.8,
    beaconCN: 10.2,
    isBeaconLocked: true,
    slewing: false,
    isEstop: false,
    target: 'TIDEMARK-1',
  },
  pose: (s) => ({ power: s.isPowered }),
  draw(c, w, h, s) {
    const row = (a: string, b: string): string => a.padEnd(22) + b.padStart(18);
    characters(
      c,
      w,
      h,
      4,
      40,
      [
        row(`AZIM: ${s.azimuth.toFixed(2)}`, MODES[s.mode] ?? s.mode.toUpperCase()),
        row(`ELEV:  ${s.elevation.toFixed(2)}`, `SAT: ${s.target}`),
        row(`POL:    ${s.polarization.toFixed(1)}`, `RF:  ${s.isBeaconLocked ? s.beaconCN.toFixed(1) : '--'} dB`),
        s.isEstop ? 'EMERGENCY STOP' : s.slewing ? 'MOVING' : s.isBeaconLocked ? 'ON SATELLITE, WATCHING FOR DRIFT' : 'NO BEACON',
      ],
      BLUE_LCD
    );
  },
});

const spectrumAnalyzer = unit({
  live: true,
  // `trace` (dBm values left to right) replaces the demonstration spectrum when the simulation supplies one
  defaults: { isPowered: true, centerFrequency: 1532e6, span: 100e6, rbw: 300e3, referenceLevel: -30, scaleDbPerDiv: 10, trace: null as readonly number[] | null, marker: true },
  running: (s) => s.isPowered,
  lamps: (s) => (s.isPowered ? { on: 'green' } : { standby: 'amber' }),
  draw(c, w, h, s, _n, t) {
    fill(c, 0, 0, w, h, '#050608');
    fill(c, 0, 0, w, 70, '#22272d');
    fill(c, 14, 10, 330, 60, '#0d5d86');
    text(c, 'Spectrum Analyzer 1', 30, 50, 32);
    text(c, '+', 368, 54, 46, DIM);
    // measurement bar
    fill(c, 0, 74, w, 118, '#14181c');
    [
      ['Input: RF', 'Coupling: DC'],
      ['Attenuation: 10 dB', 'Preamp: Off'],
      ['Average: Log power', 'Trigger: Free run'],
      ['Center freq', `${(s.centerFrequency / 1e9).toFixed(6)} GHz`],
      ['Sweep', 'Continuous'],
    ].forEach(([a, b], i) => {
      text(c, a, 26 + i * 400, 118, 31, DIM, 'left', 500);
      text(c, b, 26 + i * 400, 166, 33, INK, 'left', 500);
    });
    const [x0, y0, gw, gh] = [110, 296, w - 560, 960];
    const n = 700;
    const level = (i: number): number => {
      if (s.trace) return s.trace[Math.floor((i / n) * s.trace.length)];
      const f = s.centerFrequency + (i / n - 0.5) * s.span;
      const carrier = (fc: number, bw: number, p: number): number => p - 180 * Math.max(0, Math.abs(f - fc) / (bw / 2) - 0.94) ** 0.8;
      const signal = Math.max(-93, carrier(1532e6, 36e6, -58), carrier(1571e6, 9e6, -66), carrier(1497e6, 0.9e6, -71));
      return signal + 10 * Math.log10(0.35 + (0.9 * (noise(i, t) + noise(i + 4000, t + 0.1))) / 1.4) - 0.5;
    };
    c.strokeStyle = '#343c43';
    c.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      c.beginPath();
      c.moveTo(x0 + (gw * i) / 10, y0);
      c.lineTo(x0 + (gw * i) / 10, y0 + gh);
      c.moveTo(x0, y0 + (gh * i) / 10);
      c.lineTo(x0 + gw, y0 + (gh * i) / 10);
      c.stroke();
      if (i % 2 === 0) text(c, minus(s.referenceLevel - i * s.scaleDbPerDiv, 0), x0 - 12, y0 + (gh * i) / 10 + 12, 34, DIM, 'right', 500);
    }
    const y = (v: number): number => y0 + gh * clamp((s.referenceLevel - v) / (10 * s.scaleDbPerDiv), 0, 1);
    let peak = [0, -999];
    c.beginPath();
    for (let i = 0; i <= n; i++) {
      const v = level(i);
      if (v > peak[1]) peak = [i, v];
      c.lineTo(x0 + (gw * i) / n, y(v));
    }
    c.strokeStyle = '#ffe24a';
    c.lineWidth = 3;
    c.stroke();
    text(c, `Scale/Div ${s.scaleDbPerDiv} dB`, x0, 262, 36, INK, 'left', 500);
    text(c, `Ref Level ${minus(s.referenceLevel, 0)} dBm`, x0 + 420, 262, 36, INK, 'left', 500);
    if (s.marker) {
      const [px, py] = [x0 + (gw * peak[0]) / n, y(peak[1])];
      c.fillStyle = INK;
      c.beginPath();
      c.moveTo(px, py - 6);
      c.lineTo(px - 16, py - 36);
      c.lineTo(px + 16, py - 36);
      c.fill();
      text(c, `Mkr1  ${((s.centerFrequency + (peak[0] / n - 0.5) * s.span) / 1e9).toFixed(5)} GHz   ${minus(peak[1])} dBm`, x0 + gw, 262, 36, INK, 'right');
    }
    text(c, `Center ${(s.centerFrequency / 1e9).toFixed(5)} GHz`, x0, 1312, 36, INK, 'left', 500);
    text(c, `Res BW ${s.rbw / 1e3} kHz`, x0, 1364, 36, DIM, 'left', 500);
    text(c, 'Video BW 300 kHz', x0 + gw / 2, 1364, 36, DIM, 'center', 500);
    text(c, `Span ${(s.span / 1e6).toFixed(1)} MHz`, x0 + gw, 1312, 36, INK, 'right', 500);
    text(c, 'Sweep 1.0 ms (1001 pts)', x0 + gw, 1364, 36, DIM, 'right', 500);
    // menu panel
    const mx = w - 420;
    fill(c, mx, 204, 410, 1190, '#1b2026');
    text(c, 'Frequency', mx + 24, 256, 40);
    [
      ['Center', `${(s.centerFrequency / 1e9).toFixed(6)} GHz`],
      ['Span', `${(s.span / 1e6).toFixed(3)} MHz`],
      ['Start', `${((s.centerFrequency - s.span / 2) / 1e9).toFixed(6)} GHz`],
      ['Stop', `${((s.centerFrequency + s.span / 2) / 1e9).toFixed(6)} GHz`],
      ['CF step', '10.000 MHz'],
      ['Auto tune', ''],
    ].forEach(([a, b], i) => {
      fill(c, mx + 16, 288 + i * 180, 378, 160, i === 0 ? '#0d5d86' : '#2d343c');
      text(c, a, mx + 36, 288 + i * 180 + (b ? 62 : 94), 34, b ? '#c3ced4' : INK, 'left', 500);
      text(c, b, mx + 36, 288 + i * 180 + 120, 40);
    });
    // bottom bar
    fill(c, 0, h - 134, w, 134, '#22272d');
    ['☰', '↶', '↷', '?'].forEach((k, i) => text(c, k, 70 + i * 120, h - 48, 56, INK, 'center', 500));
    text(c, today({ month: 'short', day: 'numeric', year: 'numeric' }), w - 30, h - 78, 32, DIM, 'right', 500);
    text(c, `${utc()} UTC`, w - 30, h - 32, 32, DIM, 'right', 500);
  },
});

const buc = unit({
  defaults: { isPowered: true, isMuted: false, isLoopback: false, isExtRefLocked: true, temperature: 47, loFrequency: 7000, gain: 23, outputPower: 16 },
  lamps: (s) => (s.isPowered ? { status: !s.isExtRefLocked ? 'red' : s.temperature > 70 ? 'red blink' : 'green blink' } : {}),
});
const lnb = unit({
  defaults: { isPowered: true, isExtRefLocked: true, loFrequency: 5250, gain: 65, noiseTemperature: 43 },
});

/** The lights in the neighboring cabinets. */
const room = unit({
  defaults: { isPowered: true },
  lamps: (_s, names) =>
    Object.fromEntries(
      names.map((n, i) => [n, n === 'hvac' || n === 'utility' ? 'green' : n === 'generator' ? '' : i % 7 === 3 ? 'amber' : i % 5 === 1 ? 'green blink' : 'green'])
    ),
});

export const BEHAVIORS: Readonly<Record<string, UnitBehavior>> = {
  'tx-modem': txModem,
  'rx-modem': rxModem,
  'link-encryptor': linkEncryptor,
  agc,
  gpsdo,
  hpa,
  'hpa-power': hpaPower,
  acu,
  'spectrum-analyzer': spectrumAnalyzer,
  buc,
  lnb,
  room,
  ...SUPPORT,
};
