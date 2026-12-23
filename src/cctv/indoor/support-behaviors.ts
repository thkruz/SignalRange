/** Lights and screens of the switchover, network and power units and of the desk devices. Same rules as behaviors.ts. */
import { BAD, DIM, dot, fill, INK, localTime, MONO, noise, OK, type Pen, text, today, utc, WARN } from './draw';
import { type Lamps, type UnitBehavior, unit } from './unit-behavior';

const D = '#1c2024';
function path(c: Pen, pts: readonly [number, number][], color: string, width: number): void {
  c.beginPath();
  pts.forEach(([x, y]) => c.lineTo(x, y));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

const redundancyController = unit({
  // unit: the amplifier and the LNB that are on the air, 1 or 2
  defaults: { isPowered: true, amplifier: 1, lnb: 1, isAuto: true, isRemote: true, faults: [] as string[] },
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#1a1d21');
    fill(c, 6, 6, 330, h - 12, '#262b31');
    text(c, 'FAULTS', 20, 38, 28);
    ['Summary', 'Unit 1', 'Unit 2', 'LNB 1 and 2', 'Power supply'].forEach((k, i) => {
      dot(c, 32, 64 + i * 33, 9, s.faults.includes(k) ? BAD : OK);
      text(c, k, 54, 73 + i * 33, 26, INK, 'left', 500);
    });
    const half = (x: number, title: string, on: number, names: string, ends: readonly [string, string]): void => {
      const [y1, y2, m] = [78, 168, 123];
      fill(c, x, 6, 640, h - 12, '#dfe3e6');
      text(c, title, x + 14, 36, 25, D);
      text(c, ends[0], x + 14, m + 9, 25, D, 'left', 500);
      text(c, ends[1], x + 626, m + 9, 25, D, 'right', 500);
      [y1, y2].forEach((y, i) => {
        const live = on === i + 1;
        const color = live ? '#23a455' : '#8b9298';
        path(
          c,
          [
            [x + 110, m],
            [x + 150, m],
            [x + 180, y],
            [x + 440, y],
            [x + 470, m],
            [x + 510, m],
          ],
          color,
          live ? 8 : 3
        );
      });
      [y1, y2].forEach((y, i) => {
        const live = on === i + 1;
        c.beginPath();
        c.moveTo(x + 230, y - 28);
        c.lineTo(x + 230, y + 28);
        c.lineTo(x + 284, y);
        c.closePath();
        c.fillStyle = live ? '#23a455' : '#fff';
        c.fill();
        c.strokeStyle = D;
        c.lineWidth = 3;
        c.stroke();
        text(c, `${names} ${i + 1}`, x + 296, y - 8, 23, D, 'left', 600);
        text(c, live ? 'Online' : 'Standby', x + 296, y + 26, 23, live ? '#13713a' : '#4b5258', 'left', 600);
      });
    };
    half(346, 'Transmit: waveguide switch', s.amplifier, 'Unit', ['BUC', 'Antenna']);
    half(996, 'Receive: LNB switch', s.lnb, 'LNB', ['Feed', 'Rack']);
    ['Status', 'Operation', 'Redundancy', 'Options', 'Communication', 'Fault setup', 'Unit control', 'Info'].forEach((k, i) => {
      const [x, y] = [1646 + (i % 4) * 178, 6 + Math.floor(i / 4) * ((h - 12) / 2 + 2)];
      fill(c, x, y, 172, (h - 12) / 2 - 2, '#38414a');
      text(c, k, x + 86, y + (h - 12) / 4 + 6, 23, INK, 'center', 500);
    });
    (
      [
        ['Local', !s.isRemote],
        ['Remote', s.isRemote],
        ['Auto', s.isAuto],
        ['Manual', !s.isAuto],
      ] as [string, boolean][]
    ).forEach(([k, on], i) => {
      const [x, y] = [2362 + (i % 2) * 126, 6 + Math.floor(i / 2) * ((h - 12) / 2 + 2)];
      fill(c, x, y, 120, (h - 12) / 2 - 2, on ? '#0d5d86' : '#38414a');
      text(c, k, x + 60, y + 62, 24, INK, 'center', 500);
      if (on) dot(c, x + 100, y + 22, 9, '#ffe24a');
    });
  },
});

const refSwitch = unit({
  defaults: { isPowered: true, input: 'A', levelA: 7.1, levelB: 6.9 },
  lamps: (s) => (s.isPowered ? { psu_1: 'green', psu_2: 'green', ref: 'green' } : {}),
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#0c1b2c');
    text(c, '10 MHz reference', 24, 46, 36);
    text(c, 'Auto', w - 60, 46, 34, DIM, 'right', 500);
    dot(c, w - 34, 34, 12, OK);
    (
      [
        ['A', s.levelA],
        ['B', s.levelB],
      ] as [string, number][]
    ).forEach(([k, v], i) => {
      const y = 70 + i * 100;
      const on = s.input === k;
      fill(c, 20, y, 760, 90, on ? '#0d5d86' : '#17293b');
      text(c, `Clock ${k}`, 44, y + 58, 40);
      text(c, `${v.toFixed(1)} dBm`, 420, y + 58, 40, INK, 'right', 500);
      text(c, on ? 'In use' : 'Ready', 756, y + 58, 38, on ? '#fff' : DIM, 'right', 500);
    });
    fill(c, 810, 70, w - 830, 190, '#17293b');
    text(c, 'Switches when one', 836, 124, 34, DIM, 'left', 500);
    text(c, 'clock is weaker by', 836, 166, 34, DIM, 'left', 500);
    text(c, '3 dB', 836, 230, 52);
  },
});

const ifHybrid = unit({ defaults: { isPowered: true }, lamps: (s) => (s.isPowered ? { status1: 'green', status2: 'green', psu1: 'green', psu2: 'green' } : {}) });

const netSwitch = unit({
  // ports: numbers of the ports with something connected
  defaults: { isPowered: true, ports: [1, 2, 3, 4, 5, 6, 7, 8, 9, 23, 24], isLocating: false },
  lamps: (s) =>
    s.isPowered
      ? {
          syst: 'green',
          stat: 'green',
          psu_1: 'green',
          psu_2: 'green',
          beacon_rear: s.isLocating && 'blue',
          ...Object.fromEntries(s.ports.map((n) => [`p${n}`, n % 3 ? 'green' : 'green blink'])),
        }
      : {},
});
const routerLamps = (s: { isPowered: boolean }): Lamps => (s.isPowered ? { pwr: 'green', temp: 'green', flash: 'green blink', stat: 'green', fan: 'green' } : {});
const router = unit({ defaults: { isPowered: true }, pose: (s) => ({ power: s.isPowered }), lamps: routerLamps });
const routerLte = unit({
  defaults: { isPowered: true },
  pose: (s) => ({ power: s.isPowered }),
  lamps: (s) => (s.isPowered ? { ...routerLamps(s), wwan: 'green', rssi: 'green' } : {}),
});

const ups = unit({
  defaults: { isPowered: true, isOnBattery: false, load: 34, charge: 100, minutes: 27 },
  lamps: (s) => (s.isPowered ? { online: !s.isOnBattery && 'green', battery: s.isOnBattery && 'amber', card: 'green' } : {}),
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#9fb7bd');
    const ink = '#10191c';
    text(c, `Load ${s.load}% Batt ${s.charge}%`, 22, 82, 46, ink, 'left', 700, MONO);
    text(c, `Runtime ${s.minutes} min`, 22, 158, 52, ink, 'left', 700, MONO);
  },
});
const ats = unit({
  defaults: { isPowered: true, input: 'A', voltageA: 120, voltageB: 119, amps: 1.1 },
  lamps: (s) => {
    if (!s.isPowered) return {};
    const on: Record<string, string> = { load: 'green' };
    for (const k of ['a', 'b']) for (let i = 0; i < 7; i++) if (i < 4 || k.toUpperCase() === s.input) on[k + i] = 'green';
    for (let i = 0; i < 4; i++) on[`out${i}`] = 'green';
    return on;
  },
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#b9c9cc');
    const ink = '#10191c';
    fill(c, 0, 0, w, 74, ink);
    text(c, `Source ${s.input}`, 18, 54, 46, '#dce8ea');
    [`A  ${s.voltageA} V`, `B  ${s.voltageB} V`, `Load ${s.amps} A`].forEach((k, i) => text(c, k, 18, 134 + i * 74, 52, ink, 'left', 700, MONO));
  },
});

/** Head line of a page on a 1000 px wide canvas. Returns the height. */
function page(c: Pen, w: number, h: number, title: string, units = 1000): number {
  const k = w / units;
  c.scale(k, k);
  const v = h / k;
  fill(c, 0, 0, units, v, '#101417');
  fill(c, 0, 0, units, 58, '#1c2226');
  fill(c, 0, 58, units, 3, '#ba160c');
  text(c, title, 24, 39, 24);
  text(c, `${utc()} UTC`, units - 24, 38, 20, DIM, 'right', 500);
  return v;
}
function spectrum(c: Pen, x: number, y: number, w: number, h: number, seed: number): void {
  fill(c, x, y, w, h, '#0a0d0f');
  for (let i = 1; i < 10; i++) {
    fill(c, x + (i * w) / 10, y, 1, h, '#263036');
    if (i < 6) fill(c, x, y + (i * h) / 6, w, 1, '#263036');
  }
  c.beginPath();
  for (let i = 0; i <= 400; i++) {
    const f = i / 400;
    const carrier = (at: number, wide: number, up: number): number => up / (1 + Math.abs((f - at) / wide) ** 12);
    const level =
      0.13 + carrier(0.32, 0.11, 0.55) + carrier(0.58, 0.05, 0.4) + carrier(0.8, 0.07, 0.48) + 0.5 * Math.exp(-(((f - 0.94) / 0.004) ** 2)) + 0.05 * (noise(i, seed) - 0.5);
    c.lineTo(x + f * w, y + h - level * h);
  }
  c.strokeStyle = '#ffd34d';
  c.lineWidth = 2;
  c.stroke();
}
const PAGES: Readonly<Record<string, (c: Pen, w: number, h: number) => void>> = {
  spectrum(c, w, h) {
    const v = page(c, w, h, 'VT-01   RECEIVE SPECTRUM');
    spectrum(c, 24, 80, 952, 270, 0.3);
    text(c, 'Center 1170 MHz   Span 36 MHz   10 dB per division', 24, 376, 18, DIM, 'left', 500);
    const rows = Math.floor((v - 410) / 4);
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < 238; i++) {
        const f = i / 238;
        const on = Math.abs(f - 0.32) < 0.11 || Math.abs(f - 0.58) < 0.05 || Math.abs(f - 0.8) < 0.07 || Math.abs(f - 0.94) < 0.004;
        const n = noise(i + r * 251, r * 0.1);
        fill(c, 24 + i * 4, 394 + r * 4, 4, 4, on ? `rgb(${170 + n * 80} ${130 + n * 70} 40)` : `rgb(14 ${28 + n * 32} ${60 + n * 44})`);
      }
  },
  log(c, w, h) {
    const v = page(c, w, h, 'STATION LOG');
    (
      [
        [-12, 'VT-01', 'Beacon level normal', OK],
        [-20, 'VT-01', 'Beacon level 1.4 dB low', WARN],
        [-37, 'VT-04', 'Set to maintenance by operator', DIM],
        [-90, 'Room', 'Outside door closed', DIM],
        [-91, 'Room', 'Outside door opened, card 0114', DIM],
        [-112, 'VT-03', 'Tracking started', OK],
        [-152, 'Shift', 'Handover, no open alarms', DIM],
        [-178, 'Power', 'Generator test complete, 12 min', OK],
        [-190, 'Power', 'Generator test started', DIM],
        [-267, 'VT-02', 'Set to standby', DIM],
        [-317, 'BUC A', 'Temperature 41 °C', DIM],
        [-392, 'Shift', 'Handover, no open alarms', DIM],
      ] as [number, string, string, string][]
    ).forEach(([t, u, s, color], i) => {
      const y = 82 + i * 38;
      if (y > v - 40) return;
      if (i % 2 === 0) fill(c, 20, y - 6, 960, 38, '#171d21');
      dot(c, 40, y + 13, 7, color);
      text(c, utc(t), 62, y + 20, 20, INK, 'left', 500, MONO);
      text(c, u, 150, y + 20, 20);
      text(c, s, 270, y + 20, 20, INK, 'left', 500);
    });
  },
  schedule(c, w, h) {
    const v = page(c, w, h, `SCHEDULE   ${today({ weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}`);
    for (let i = 0; i <= 8; i++) {
      const x = 130 + i * 104;
      text(c, `${utc(i * 60 - 120).slice(0, 2)}:00`, x, 92, 17, DIM, 'center', 500);
      fill(c, x, 104, 1, v - 130, '#263036');
    }
    (
      [
        ['VT-01', [[0, 8, 'TIDEMARK-1, full time', '#2b6b45']]],
        [
          'VT-02',
          [
            [2.6, 1.2, 'Loopback test', '#31536e'],
            [5, 3, 'Reserve for VT-01', '#4a4f55'],
          ],
        ],
        [
          'VT-03',
          [
            [0.6, 2.6, 'Pass 4471', '#2b6b45'],
            [4.4, 1.7, 'Pass 4472', '#31536e'],
          ],
        ],
        ['VT-04', [[0, 5.5, 'Maintenance: new feed window', '#7a5a20']]],
        ['Station', [[4, 0.8, 'Backup test', '#8c2219']]],
      ] as [string, [number, number, string, string][]][]
    ).forEach(([u, jobs], i) => {
      const y = 118 + i * 82;
      text(c, u, 24, y + 38, 21);
      for (const [a, n, s, color] of jobs) {
        fill(c, 130 + a * 104, y, n * 104 - 4, 62, color);
        text(c, s, 142 + a * 104, y + 38, 18, INK, 'left', 500);
      }
    });
    fill(c, 130 + (2 + Number(utc().slice(3)) / 60) * 104, 98, 3, v - 124, '#ff4b3a');
  },
};
const wallDisplay = unit({
  defaults: { isPowered: true },
  draw(c, w, h) {
    const v = page(c, w, h, 'NATS   VERMONT GROUND STATION', 1600);
    [
      ['VT-01', '9.0 m   C-band', 'TIDEMARK-1', '10.2 dB', OK],
      ['VT-02', '7.3 m', 'Standby', '--', DIM],
      ['VT-03', '3.7 m   radome', 'Pass 4471', '8.7 dB', OK],
      ['VT-04', '2.4 m', 'Maintenance', '--', WARN],
    ].forEach(([a, b, st, q, color], i) => {
      const x = 24 + i * 390;
      fill(c, x, 84, 374, 236, '#1a2024');
      fill(c, x, 84, 374, 8, color);
      text(c, a, x + 22, 152, 50);
      text(c, b, x + 352, 150, 22, DIM, 'right', 500);
      text(c, st, x + 22, 214, 34, INK, 'left', 500);
      text(c, q, x + 22, 292, 54, q === '--' ? DIM : color);
      text(c, 'Eb/N0', x + 352, 290, 22, DIM, 'right', 500);
    });
    fill(c, 24, 340, 930, v - 364, '#1a2024');
    text(c, 'VT-01 receive', 46, 378, 24, DIM, 'left', 500);
    spectrum(c, 46, 396, 886, v - 442, 0.7);
    fill(c, 974, 340, 602, v - 364, '#1a2024');
    text(c, 'Next', 998, 378, 24, DIM, 'left', 500);
    (
      [
        [4, 'VT-02', 'Loopback test'],
        [40, 'VT-03', 'Pass 4471 ends'],
        [88, 'Station', 'Backup test'],
        [112, 'VT-03', 'Pass 4472 starts'],
        [328, 'Shift', 'Handover'],
      ] as [number, string, string][]
    ).forEach(([t, u, s], i) => {
      const y = 424 + i * 48;
      text(c, utc(t), 998, y, 28, INK, 'left', 600, MONO);
      text(c, u, 1104, y, 28);
      text(c, s, 1232, y, 28, INK, 'left', 500);
    });
    dot(c, 1010, v - 60, 11, OK);
    text(c, 'No open alarms', 1034, v - 50, 30);
  },
});
const deskPhone = unit({
  defaults: { isPowered: true },
  draw(c, w, h) {
    const k = w / 800;
    c.scale(k, k);
    const v = h / k;
    fill(c, 0, 0, 800, v, '#17262f');
    fill(c, 0, 0, 800, 62, '#0f1a21');
    text(c, 'Operations', 24, 42, 30);
    text(c, `${utc()}   ${today({ day: 'numeric', month: 'short' })}`, 776, 42, 28, DIM, 'right', 500);
    [
      ['Line 1', 'Ready'],
      ['Operations center', 'Speed dial'],
      ['On-call engineer', 'Speed dial'],
      ['Station manager', 'Speed dial'],
      ['Gate', 'Intercom'],
    ].forEach(([a, b], i) => {
      const y = 78 + i * 64;
      fill(c, 16, y, 768, 56, i ? '#20323d' : '#2b6b45');
      text(c, a, 36, y + 38, 27);
      text(c, b, 764, y + 38, 22, i ? DIM : INK, 'right', 500);
    });
    ['Redial', 'New call', 'Forward all'].forEach((s, i) => {
      fill(c, 16 + i * 200, v - 56, 184, 48, '#0f1a21');
      text(c, s, 108 + i * 200, v - 23, 24, INK, 'center', 500);
    });
  },
});
const deskHeight = (inches: string): UnitBehavior =>
  unit({
    defaults: { isPowered: true },
    draw(c, w, h) {
      fill(c, 0, 0, w, h, '#050607');
      text(c, inches, w / 2, h * 0.82, h * 0.86, '#ffffff', 'center', 700);
    },
  });

const workstation = unit({ defaults: { isPowered: true }, lamps: (s) => (s.isPowered ? { power: 'white', disk: 'white blink' } : {}) });
const monitor = unit({
  defaults: { isPowered: true, page: '' },
  lamps: (s) => ({ power: s.isPowered ? 'white' : '' }),
  draw(c, w, h, s) {
    if (PAGES[s.page]) {
      PAGES[s.page](c, w, h);
      return;
    }
    const k = w / 1000;
    c.scale(k, k);
    const v = h / k;
    fill(c, 0, 0, 1000, v, '#101417');
    fill(c, 0, 0, 1000, 58, '#1c2226');
    fill(c, 0, 58, 1000, 3, '#ba160c');
    text(c, 'VERMONT GROUND STATION', 24, 39, 24);
    text(c, `${utc()} UTC`, 976, 38, 20, DIM, 'right', 500);
    [
      ['VT-01', '9.0 m   C-band', 'TIDEMARK-1', 'Az 143.30   El 31.80', '10.2 dB'],
      ['VT-02', '7.3 m', 'Standby', 'Az 180.00   El 45.00', '--'],
      ['VT-03', '3.7 m   radome', 'Tracking', 'Az 218.40   El 27.10', '8.7 dB'],
      ['VT-04', '2.4 m', 'Maintenance', 'Stowed', '--'],
    ].forEach(([a, b, st, p, q], i) => {
      const y = 78 + i * 88;
      fill(c, 20, y, 610, 76, '#1a2024');
      fill(c, 20, y, 6, 76, ['#35d673', '#8fa0a6', '#35d673', '#ffb13b'][i]);
      text(c, a, 42, y + 34, 25);
      text(c, b, 42, y + 60, 17, DIM, 'left', 500);
      text(c, st, 200, y + 34, 20, INK, 'left', 500);
      text(c, p, 200, y + 60, 17, DIM, 'left', 500);
      text(c, q, 610, y + 46, 24, q === '--' ? DIM : OK, 'right');
    });
    fill(c, 650, 78, 330, 340, '#1a2024');
    text(c, 'VT-01 beacon, last hour', 666, 106, 18, DIM, 'left', 500);
    c.beginPath();
    for (let i = 0; i <= 100; i++) c.lineTo(666 + i * 3, 220 + 12 * Math.sin(i / 9) + 14 * (noise(i, 0) - 0.5));
    c.strokeStyle = OK;
    c.lineWidth = 2.5;
    c.stroke();
    text(c, 'Room 21.4 °C', 666, 330, 20, INK, 'left', 500);
    text(c, 'Utility power, UPS A and B 100%', 666, 362, 18, DIM, 'left', 500);
    fill(c, 20, 436, 960, v - 456, '#1a2024');
    [`${utc(-12)}  VT-01  Beacon level normal`, `${utc(-37)}  VT-04  Set to maintenance by operator`, `${utc(-90)}  Room   Door closed`].forEach((s, i) =>
      text(c, s, 40, 466 + i * 30, 18, DIM, 'left', 500, MONO)
    );
  },
});
const keyboard = unit({ defaults: { isPowered: true }, lamps: () => ({ num: 'green' }) });

const laptop = unit({
  defaults: { isPowered: true },
  draw(c, w, h) {
    const k = w / 1000;
    c.scale(k, k);
    const v = h / k;
    fill(c, 0, 0, 1000, v, '#101417');
    fill(c, 0, 0, 1000, 54, '#1c2226');
    fill(c, 0, 54, 1000, 3, '#ba160c');
    text(c, 'VT-01   BACKUP PATHS', 24, 37, 24);
    text(c, `${utc()} UTC`, 976, 36, 20, DIM, 'right', 500);
    [
      ['Transmit modem', 'Modem 1', 'Modem 2'],
      ['Upconverter and amplifier', 'BUC A, HPA A', 'BUC B, HPA B'],
      ['LNB', 'LNB A', 'LNB B'],
      ['Receive modem', 'Receiver A', 'Receiver B'],
      ['10 MHz reference', 'Clock A', 'Clock B'],
      ['Network', 'Switch A, fiber', 'Switch B, cellular'],
      ['Power', 'UPS A', 'UPS B'],
    ].forEach(([a, on, spare], i) => {
      const y = 74 + i * 68;
      fill(c, 20, y, 960, 58, '#1a2024');
      text(c, a, 40, y + 37, 22, INK, 'left', 500);
      dot(c, 385, y + 30, 8, OK);
      text(c, on, 404, y + 37, 22);
      dot(c, 685, y + 30, 8, '#8fa0a6');
      text(c, spare, 704, y + 37, 22, DIM, 'left', 500);
    });
    text(c, 'Green: in use.   Gray: ready to take over.', 24, v - 16, 18, DIM, 'left', 500);
  },
});

const phone = unit({
  defaults: { isPowered: true },
  draw(c, w, h) {
    const k = w / 400;
    c.scale(k, k);
    const v = h / k;
    fill(c, 0, 0, 400, v, '#152029');
    text(c, localTime(), 22, 30, 18);
    text(c, 'LTE   84%', 378, 30, 17, INK, 'right');
    text(c, localTime(), 200, 170, 92, INK, 'center', 400);
    text(c, today({ weekday: 'long', month: 'long', day: 'numeric' }, -5), 200, 208, 21, INK, 'center', 500);
    [
      ['Station alarms', 'VT-01  Beacon level normal', `${utc(-12)} UTC`, OK],
      ['Operations center', `Backup test at ${utc(88)} UTC. Call me first?`, `${utc(-27)} UTC`, '#3a8bff'],
      ['Station alarms', 'VT-04  Set to maintenance', `${utc(-37)} UTC`, WARN],
    ].forEach(([a, b, t, color], i) => {
      const y = 270 + i * 112;
      c.fillStyle = '#26343f';
      c.beginPath();
      c.roundRect(16, y, 368, 98, 14);
      c.fill();
      dot(c, 40, y + 29, 8, color);
      text(c, a, 58, y + 36, 19);
      text(c, t, 368, y + 36, 15, DIM, 'right', 500);
      text(c, b, 32, y + 72, 17.5, INK, 'left', 500);
    });
    fill(c, 140, v - 16, 120, 5, '#8fa0a6');
  },
});

export const SUPPORT: Readonly<Record<string, UnitBehavior>> = {
  'redundancy-controller': redundancyController,
  'ref-switch': refSwitch,
  'if-hybrid': ifHybrid,
  'net-switch': netSwitch,
  router,
  'router-lte': routerLte,
  ups,
  ats,
  'desk-phone': deskPhone,
  'wall-display': wallDisplay,
  'sit-stand-desk': deskHeight('29.0'),
  'sit-stand-desk-up': deskHeight('40.6'),
  workstation,
  monitor,
  keyboard,
  laptop,
  phone,
};
