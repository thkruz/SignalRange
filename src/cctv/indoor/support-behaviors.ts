/** Lights and screens of the switchover, network and power units and of the desk devices. Same rules as behaviors.ts. */
import { BAD, DIM, dot, fill, INK, MONO, OK, type Pen, text, today, utc } from './draw';
import type { StationBoard } from './station-board';
import { drawDesk, drawLocked, drawWall } from './station-pages';
import { type Lamps, type UnitBehavior, unit } from './unit-behavior';

const D = '#1c2024';
/** The lamp of a fault row nothing reports on */
const UNKNOWN = '#6b747b';
function path(c: Pen, pts: readonly [number, number][], color: string, width: number): void {
  c.beginPath();
  pts.forEach(([x, y]) => c.lineTo(x, y));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

const redundancyController = unit({
  // unit: the amplifier and the LNB that are on the air, 1 or 2
  defaults: { isPowered: true, amplifier: 1, lnb: 1, isAuto: true, isRemote: true, faults: [] as string[], isSecondUnitKnown: true, isLnbKnown: true, isModeKnown: true },
  draw(c, w, h, s) {
    fill(c, 0, 0, w, h, '#1a1d21');
    fill(c, 6, 6, 330, h - 12, '#262b31');
    text(c, 'FAULTS', 20, 38, 28);
    ['Summary', 'Unit 1', 'Unit 2', 'LNB 1 and 2', 'Power supply'].forEach((k, i) => {
      const isUnknown = k === 'LNB 1 and 2' ? !s.isLnbKnown : k === 'Unit 2' && !s.isSecondUnitKnown;
      dot(c, 32, 64 + i * 33, 9, s.faults.includes(k) ? BAD : isUnknown ? UNKNOWN : OK);
      text(c, k, 54, 73 + i * 33, 26, INK, 'left', 500);
    });
    // `on` is 0 when nothing is known about which unit the switch has on the air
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
        const isUnknown = on === 0 || (i === 1 && !s.isSecondUnitKnown);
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
        text(c, isUnknown ? 'No data' : live ? 'Online' : 'Standby', x + 296, y + 26, 23, live ? '#13713a' : '#4b5258', 'left', 600);
      });
    };
    half(346, 'Transmit: waveguide switch', s.amplifier, 'Unit', ['BUC', 'Antenna']);
    half(996, 'Receive: LNB switch', s.isLnbKnown ? s.lnb : 0, 'LNB', ['Feed', 'Rack']);
    ['Status', 'Operation', 'Redundancy', 'Options', 'Communication', 'Fault setup', 'Unit control', 'Info'].forEach((k, i) => {
      const [x, y] = [1646 + (i % 4) * 178, 6 + Math.floor(i / 4) * ((h - 12) / 2 + 2)];
      fill(c, x, y, 172, (h - 12) / 2 - 2, '#38414a');
      text(c, k, x + 86, y + (h - 12) / 4 + 6, 23, INK, 'center', 500);
    });
    (
      [
        ['Local', !s.isRemote],
        ['Remote', s.isRemote],
        ['Auto', s.isModeKnown && s.isAuto],
        ['Manual', s.isModeKnown && !s.isAuto],
      ] as [string, boolean][]
    ).forEach(([k, on], i) => {
      const [x, y] = [2362 + (i % 2) * 126, 6 + Math.floor(i / 2) * ((h - 12) / 2 + 2)];
      fill(c, x, y, 120, (h - 12) / 2 - 2, on ? '#0d5d86' : '#38414a');
      text(c, k, x + 60, y + 66, 30, INK, 'center', 500);
      if (on) dot(c, x + 100, y + 88, 9, '#ffe24a');
    });
    // Over Local and Remote: what they switch
    text(c, 'HPA control', 2485, 36, 32, '#fff', 'center', 700);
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

const board = null as StationBoard | null;
const wallDisplay = unit({ defaults: { isPowered: true, board }, draw: (c, w, h, s) => drawWall(c, w, h, s.board) });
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
  defaults: { isPowered: true, hasPicture: true, page: '', board },
  lamps: (s) => ({ power: s.isPowered ? 'white' : '' }),
  draw(c, w, h, s) {
    if (s.hasPicture) drawDesk(c, w, h, s.page, s.board);
    else text(c, 'No signal', w / 2, h / 2, h / 12, INK, 'center', 500);
  },
});
const keyboard = unit({ defaults: { isPowered: true }, lamps: () => ({ num: 'green' }) });

const laptop = unit({ defaults: { isPowered: true }, draw: drawLocked });

const phone = unit({
  defaults: { isPowered: true },
  draw(c, w, h) {
    const k = w / 400;
    c.scale(k, k);
    const v = h / k;
    fill(c, 0, 0, 400, v, '#152029');
    text(c, utc(), 22, 30, 18);
    text(c, 'LTE', 378, 30, 17, INK, 'right');
    text(c, utc(), 200, 170, 92, INK, 'center', 400);
    text(c, today({ weekday: 'long', month: 'long', day: 'numeric' }), 200, 208, 21, INK, 'center', 500);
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
  'ups-230': ups,
  ats,
  'ats-230': ats,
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
