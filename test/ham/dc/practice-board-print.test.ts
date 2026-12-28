import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOARD_COMPONENTS, BOARD_SUPPLY_V, LED_SERIES_OHMS, R1_OHMS } from '../../../src/ham/dc/circuit-board';
import mates from '../../../src/ham/ui/bench3d/ham-mates.json';
import { BOARD_POINTS } from '../../../src/ham/ui/panels/meter-panel';

interface Table {
  supply: string;
  points: { name: string; at: [number, number]; node: string }[];
  parts: { ref: string; at: [number, number]; print: string[]; ohms?: number; bands?: string[]; color?: string }[];
}
/** What the source of the model prints. A checkout without the private art has none, nor has one from before the table. */
const TABLE = 'src/private/art/equipment/ham-bench/practice-board.json';
const DIGITS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray', 'white'];
const model = mates['practice-board'];

describe('the practice board on the bench', () => {
  it('has a test point for each name that the meter offers, and no other', () => {
    const names = model.mates.filter((m) => m.type === 'test-point').map((m) => m.label);
    expect([...names].sort()).toEqual(BOARD_POINTS.map(([, label]) => label).sort());
  });

  it('has a red lamp, as the parts list says', () => {
    expect(BOARD_COMPONENTS.find((c) => c.refdes === 'LED1')!.value).toMatch(/^red/u);
    const [r, g, b] = model.leds[0].color.match(/[0-9a-f]{2}/gu)!.map((h) => Number.parseInt(h, 16));
    expect(r).toBeGreaterThan(2 * Math.max(g, b));
  });
});

describe.skipIf(!existsSync(TABLE))('the print of the practice board', () => {
  const table = (existsSync(TABLE) ? JSON.parse(readFileSync(TABLE, 'utf8')) : { parts: [], points: [] }) as Table;
  const partOf = (ref: string) => table.parts.find((p) => p.ref === ref)!;

  it('names each part of the circuit once, and no loose part', () => {
    const inCircuit = BOARD_COMPONENTS.filter((c) => c.inCircuit && c.refdes !== 'BT1').map((c) => c.refdes);
    expect(table.parts.map((p) => p.ref).sort()).toEqual(inCircuit.sort());
    for (const p of table.parts) expect(p.print[0]).toBe(p.ref);
  });

  it('gives the values of the circuit', () => {
    for (const ref of ['R1', 'R2', 'F1']) expect(partOf(ref).print.slice(1).join(', ')).toBe(BOARD_COMPONENTS.find((c) => c.refdes === ref)!.value);
    expect(BOARD_COMPONENTS.find((c) => c.refdes === 'Q1')!.value).toContain(partOf('Q1').print[1]);
    expect(table.supply).toContain(`BT1 ${BOARD_SUPPLY_V} V`);
  });

  it.each([
    ['R1', R1_OHMS],
    ['R2', LED_SERIES_OHMS],
  ])('has the color bands of the value of %s', (ref, ohms) => {
    const { bands = [], ohms: printed } = partOf(ref);
    const [tens, ones, zeros] = bands.map((b) => DIGITS.indexOf(b));
    expect((tens * 10 + ones) * 10 ** zeros).toBe(ohms);
    expect(printed).toBe(ohms);
  });

  it('has the points where the game has them', () => {
    for (const { name, at } of table.points) {
      const mate = model.mates.find((m) => m.label === name)!;
      expect([Math.round(mate.at[0] * 1000), Math.round(-mate.at[2] * 1000)]).toEqual(at);
    }
  });
});
