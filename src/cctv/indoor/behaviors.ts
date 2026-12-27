/**
 * What each unit shows for a given state. Field names are the simulation's own.
 * Defaults are the VT-01 station values. lamps: '' | color | 'color blink'. pose: switches 0/1, knobs in degrees clockwise.
 * draw: the picture on a display, laid out like the display of the real product. Canvas scale is 10 px per mm.
 */

import { BAD, BLUE_LCD, characters, clamp, DIM, dot, fill, GREEN_LCD, hertz, INK, minus, OK, sevenSegment, stationClock, text, today, utc, WARN } from './draw';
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
      { hasCarrier: false, hasLock: false },
      { hasCarrier: false, hasLock: false },
      { hasCarrier: false, hasLock: false },
      { hasCarrier: false, hasLock: false },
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
    /** Off in the pictures of the cabinets next door, which are taken once */
    hasTime: true,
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
  draw(c, w, h, s) {
    const at = stationClock.ms / 1000;
    const two = (n: number): string => String(Math.floor(n)).padStart(2, '0');
    sevenSegment(c, w, h, s.hasTime ? two((at / 3600) % 24) + two((at / 60) % 60) + two(at % 60) : '      ', '#47ff5e', '#0d1a0e', [1, 3]);
  },
});

/** Which picture the amplifier shows. A state without the simulation's own `operatingState` stands for itself. */
export function hpaPicture(s: {
  isPowered: boolean;
  operatingState?: string;
  isHpaEnabled: boolean;
  isTripped?: boolean;
  isLimiting?: boolean;
  isFaulted?: boolean;
  temperature: number;
}): 'off' | 'warming' | 'standby' | 'transmit' | 'limiting' | 'tripped' | 'fault' {
  if (!s.isPowered) return 'off';
  if (s.isTripped) return 'tripped';
  if (s.operatingState === 'warming') return 'warming';
  if (s.isFaulted || s.temperature > 70) return 'fault';
  if (!s.isHpaEnabled) return 'standby';

  return s.isLimiting ? 'limiting' : 'transmit';
}
const STANDBY_BLUE = '#4aa3ff';
const HEADLINES = {
  warming: ['WARM-UP', WARN, 'The heater of the tube is warming up. No transmission yet.'],
  standby: ['STANDBY', STANDBY_BLUE, 'Ready. The beam is off.'],
  transmit: ['TRANSMIT', OK, 'The beam is on.'],
  limiting: ['LIMITING', WARN, 'The beam is on. Output is held at the station limit.'],
  tripped: ['TRIPPED', BAD, 'High power trip. The output is latched off until it is reset.'],
  fault: ['FAULT', BAD, 'The beam is off. Clear the fault, then press Reset.'],
} as const;

const hpa = unit({
  defaults: {
    isPowered: true,
    backOff: 10,
    outputPower: 50,
    isAlcEnabled: true,
    isOverdriven: false,
    temperature: 45,
    isHpaEnabled: true,
    /** Power goes out only with drive behind it */
    isRadiating: true,
    operatingState: undefined as string | undefined,
    warmupRemaining: 0,
    /** Heater time of a cold start, seconds: the full length of the bar */
    warmupTotal: 300,
    isEnableRequested: false,
    isTripped: false,
    isLimiting: false,
    /** False for an amplifier that the game does not simulate */
    isKnown: true,
  },
  running: (s) => s.isKnown && s.isPowered,
  draw(c, w, h, s) {
    if (!s.isKnown) {
      fill(c, 0, 0, w, h, '#14181c');
      text(c, 'No data', w / 2, h / 2, 120, DIM, 'center');
      return;
    }
    const picture = hpaPicture(s);
    if (picture === 'off') return;
    const [title, color, line] = HEADLINES[picture];
    const isBad = picture === 'tripped' || picture === 'fault';
    const onTitle = isBad ? '#ffffff' : '#0b0e11';
    const isOn = picture === 'transmit' || picture === 'limiting';
    fill(c, 0, 0, w, h, '#14181c');
    fill(c, 0, 0, w, 190, color);
    text(c, title, 60, 138, 120, onTitle);
    text(c, 'KT-2200C', w - 60, 122, 66, onTitle, 'right');
    text(c, line, 60, 288, 62, INK, 'left', 500);
    const box = (x: number, y: number, bw: number, bh: number, label: string): void => {
      fill(c, x, y, bw, bh, '#232a31');
      text(c, label, x + 36, y + 74, 52, DIM, 'left', 500);
    };
    if (picture === 'warming') {
      const left = Math.max(0, Math.ceil(s.warmupRemaining));
      box(60, 350, w - 120, 620, 'Time to standby');
      text(c, `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, w / 2, 760, 330, INK, 'center');
      fill(c, 110, 860, w - 220, 60, '#38414a');
      fill(c, 110, 860, (w - 220) * clamp(1 - left / s.warmupTotal, 0, 1), 60, WARN);
      text(c, s.isEnableRequested ? 'Then it transmits by itself.' : 'Then it waits in standby.', 60, 1060, 62, INK, 'left', 500);
    } else {
      const isOut = isOn && s.isRadiating;
      const watts = 10 ** ((s.outputPower - 30) / 10);
      box(60, 350, 1240, 620, 'Output power');
      text(c, isOut ? minus(s.outputPower) : '--', 1000, 700, 280, s.isOverdriven && isOut ? BAD : INK, 'right');
      text(c, 'dBm', 1040, 700, 90, DIM);
      text(c, isOut ? `${watts < 10 ? watts.toFixed(1) : Math.round(watts)} W` : 'No output', 1000, 860, 110, isOut ? INK : DIM, 'right');
      box(1340, 350, w - 1400, 290, 'Output back-off');
      text(c, `${s.backOff.toFixed(1)} dB`, w - 100, 570, 120, INK, 'right');
      box(1340, 680, w - 1400, 290, 'Level control');
      text(c, s.isAlcEnabled ? 'On' : 'Off', w - 100, 900, 120, s.isAlcEnabled ? INK : WARN, 'right');
      const note =
        picture === 'tripped'
          ? 'High power trip'
          : picture === 'fault'
            ? s.temperature > 70
              ? 'Temperature too high'
              : 'Summary fault'
            : s.isOverdriven && isOn
              ? 'Too much drive'
              : 'No faults';
      dot(c, 90, 1042, 26, isBad ? BAD : note === 'No faults' ? OK : WARN);
      text(c, `${note}     Tube ${s.temperature.toFixed(0)} °C`, 140, 1062, 62, INK, 'left', 500);
    }
    const keys: [string, string | false][] = [
      ['Transmit', isOn && OK],
      ['Standby', picture === 'standby' && STANDBY_BLUE],
      ['Attenuator', false],
      ['Faults', isBad && BAD],
      ['Reset', false],
    ];
    keys.forEach(([label, lit], i) => {
      const bw = (w - 120 - 4 * 30) / 5;
      const x = 60 + i * (bw + 30);
      fill(c, x, 1150, bw, h - 1210, '#38414a');
      if (lit) fill(c, x, 1150, bw, 26, lit);
      text(c, label, x + bw / 2, 1150 + (h - 1210) / 2 + 28, 74, INK, 'center', 500);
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

const acu = unit({
  defaults: {
    isPowered: true,
    /** As the ACU page prints it */
    mode: 'MANUAL',
    azimuth: 0,
    elevation: 0,
    polarization: 0,
    beaconCN: null as number | null,
    lock: 'UNLOCKED',
    isMoving: false,
    isFaulted: false,
    target: '',
  },
  pose: (s) => ({ power: s.isPowered }),
  draw(c, w, h, s) {
    const row = (a: string, b: string): string => a.padEnd(18) + b.slice(0, 22).padStart(22);
    const doing = s.isFaulted ? 'AUTOMATION FAULT' : s.isMoving ? 'MOVING' : s.lock === 'LOCKED' ? 'ON SATELLITE' : 'READY';
    characters(
      c,
      w,
      h,
      4,
      40,
      [
        row(`AZIM: ${s.azimuth.toFixed(2).padStart(6)}`, s.mode),
        row(`ELEV: ${s.elevation.toFixed(2).padStart(6)}`, s.target ? `SAT: ${s.target.toUpperCase()}` : ''),
        row(`POL:  ${s.polarization.toFixed(1).padStart(6)}`, `BEACON: ${s.beaconCN === null ? '--' : s.beaconCN.toFixed(1)} dB`),
        row(doing, `BEACON ${s.lock}`),
      ],
      BLUE_LCD
    );
  },
});

const spectrumAnalyzer = unit({
  live: true,
  // `trace` (dBm, left to right) and `marker` are the simulated analyzer's; without them the graticule stays empty
  defaults: {
    isPowered: true,
    hasSupply: true,
    centerFrequency: 1532e6,
    span: 100e6,
    rbw: 300e3,
    referenceLevel: -30,
    scaleDbPerDiv: 10,
    trace: null as readonly number[] | null,
    marker: null as { at: number; level: number } | null,
  },
  running: (s) => s.isPowered,
  lamps: (s) => (s.isPowered ? { on: 'green' } : { standby: s.hasSupply && 'amber' }),
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#050608');
    fill(c, 0, 0, w, 70, '#22272d');
    fill(c, 14, 10, 330, 60, '#0d5d86');
    text(c, 'Spectrum Analyzer 1', 30, 50, 32);
    text(c, '+', 368, 54, 46, DIM);
    // measurement bar
    fill(c, 0, 74, w, 118, '#14181c');
    [
      ['Input: RF', 'Coupling: DC'],
      ['Center freq', `${(s.centerFrequency / 1e9).toFixed(6)} GHz`],
      ['Span', hertz(s.span, 3)],
      ['Trigger', 'Free run'],
    ].forEach(([a, b], i) => {
      text(c, a, 26 + i * 400, 118, 31, DIM, 'left', 500);
      text(c, b, 26 + i * 400, 166, 33, INK, 'left', 500);
    });
    const [x0, y0, gw, gh] = [110, 296, w - 560, 960];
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
    const trace = s.trace ?? [];
    if (trace.length > 0) {
      c.beginPath();
      for (let i = 0; i <= 700; i++) c.lineTo(x0 + (gw * i) / 700, y(trace[Math.min(trace.length - 1, Math.floor((i / 700) * trace.length))]));
      c.strokeStyle = '#ffe24a';
      c.lineWidth = 3;
      c.stroke();
    }
    text(c, `Scale/Div ${s.scaleDbPerDiv.toFixed(0)} dB`, x0, 262, 36, INK, 'left', 500);
    text(c, `Ref Level ${minus(s.referenceLevel, 0)} dBm`, x0 + 420, 262, 36, INK, 'left', 500);
    if (s.marker) {
      const { at, level } = s.marker;
      const [px, py] = [x0 + gw * at, y(level)];
      c.fillStyle = INK;
      c.beginPath();
      c.moveTo(px, py - 6);
      c.lineTo(px - 16, py - 36);
      c.lineTo(px + 16, py - 36);
      c.fill();
      text(c, `Mkr1  ${((s.centerFrequency + (at - 0.5) * s.span) / 1e9).toFixed(5)} GHz   ${minus(level)} dBm`, x0 + gw, 262, 36, INK, 'right');
    }
    text(c, `Center ${(s.centerFrequency / 1e9).toFixed(5)} GHz`, x0, 1312, 36, INK, 'left', 500);
    text(c, `Res BW ${hertz(s.rbw)}`, x0, 1364, 36, DIM, 'left', 500);
    text(c, `Span ${hertz(s.span)}`, x0 + gw, 1312, 36, INK, 'right', 500);
    // menu panel
    const mx = w - 420;
    fill(c, mx, 204, 410, 1190, '#1b2026');
    text(c, 'Frequency', mx + 24, 256, 40);
    [
      ['Center', `${(s.centerFrequency / 1e9).toFixed(6)} GHz`],
      ['Span', hertz(s.span, 3)],
      ['Start', `${((s.centerFrequency - s.span / 2) / 1e9).toFixed(6)} GHz`],
      ['Stop', `${((s.centerFrequency + s.span / 2) / 1e9).toFixed(6)} GHz`],
      ['Res BW', hertz(s.rbw)],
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

/** klgs raises its over-temperature alarm above this */
const BUC_TOO_HOT_C = 70;
const buc = unit({
  defaults: { isPowered: true, isMuted: false, isLoopback: false, isExtRefLocked: true, temperature: 47, loFrequency: 7000, gain: 23, outputPower: 16 },
  lamps: (s) => (s.isPowered ? { status: !s.isExtRefLocked ? 'red' : s.temperature > BUC_TOO_HOT_C ? 'red blink' : 'green blink' } : {}),
});
const NO_OUTPUT_DBM = -60;
/** The same upconverter as a rack unit, with a display */
const rackBuc = unit({
  defaults: { isPowered: true, isMuted: false, isExtRefLocked: true, temperature: 47, gain: 23, outputPower: 16 },
  lamps: (s) =>
    s.isPowered
      ? {
          power: 'green',
          lock: s.isExtRefLocked ? 'green' : 'red',
          mute: s.isMuted && 'amber',
          alarm: (!s.isExtRefLocked || s.temperature > BUC_TOO_HOT_C) && 'red',
        }
      : {},
  draw(c, w, h, s) {
    if (!s.isPowered) return;
    const out = s.isMuted ? 'OUTPUT MUTED' : `OUT ${s.outputPower > NO_OUTPUT_DBM ? s.outputPower.toFixed(1).padStart(5) : ' --.-'} dBm`;
    const lines = [`${out.padEnd(15)}${s.temperature.toFixed(0).padStart(3)}°C`, `GAIN ${s.gain.toFixed(1).padStart(4)} dB  ${s.isExtRefLocked ? 'LOCKED' : 'NO REF'}`];
    characters(c, w, h, 2, 20, lines, BLUE_LCD);
  },
});
/** Used for tests of the station's own uplink; no mission switches it on */
const loopTranslator = unit({
  defaults: { isPowered: true, isLoopOn: false },
  lamps: (s) => (s.isPowered ? { power: 'green', lock: 'green', on: s.isLoopOn && 'amber' } : {}),
  draw(c, w, h, s) {
    if (s.isPowered) characters(c, w, h, 2, 20, ['TEST LOOP', s.isLoopOn ? 'ON' : 'OFF'], BLUE_LCD);
  },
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

/** The red clock of the operations room, which says `UTC` under the time as its print did */
const utcClockFace = unit({
  defaults: {},
  draw(c, w, h) {
    fill(c, 25, 25, w - 50, 205, '#0a0606');
    text(c, new Date(stationClock.ms).toISOString().slice(11, 19), w / 2, 175, 135, '#ff4b32', 'center', 700);
    text(c, 'UTC', w / 2, h - 20, 34, INK, 'center', 700);
  },
});

export const BEHAVIORS: Readonly<Record<string, UnitBehavior>> = {
  'utc-clock': utcClockFace,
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
  'rack-buc': rackBuc,
  'loop-translator': loopTranslator,
  lnb,
  room,
  ...SUPPORT,
};
