/** Every unit outside the rooms that names a model has it, with the connectors its cables go to, and a waveguide takes only its own flange */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import { canConnect, PORT_NAMES, type PortFacts } from '../../src/site3d/layout/connect';
import gw01 from '../../src/site3d/layout/gw-01.json';
import sh02 from '../../src/site3d/layout/sh-02.json';
import type { ConnectorId, PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import vt01 from '../../src/site3d/layout/vt-01.json';

const catalog = catalogFile as unknown as PartsCatalog;
const flange: PortFacts = { label: 'Flange', connector: 'wr75', gender: 'none', signals: ['rf-ku-band'] };

describe('models of the units outside', () => {
  it.each([
    ['GW-01', gw01, 12],
    ['SH-02', sh02, 12],
    ['VT-01', vt01, 5],
  ])('%s: each is in the catalog with every connector in use', (_, file, least) => {
    const layout = file as unknown as SiteLayout;
    const units = Object.entries(layout.outside).filter(([, end]) => end.model);
    const missing = units.flatMap(([unit, { model }]) => {
      const labels = catalog[model!]?.ports.map((p) => p.label);
      if (!labels) return [`${unit}: no model ${model}`];
      const used = layout.cables.flatMap((c) => [c.from, c.to]).filter((ref) => ref.startsWith(`@${unit}:`));

      return used.filter((ref) => !labels.includes(ref.slice(unit.length + 2)));
    });

    expect(units.length).toBeGreaterThanOrEqual(least);
    expect(missing).toEqual([]);
  });
});

// The packed files are not in git: without them there is nothing to check
const PACKED = 'public/cctv/vermont/indoor/rooms.json';

describe.skipIf(!existsSync(PACKED))('the add list of the level editor', () => {
  it('has every unit outside the rooms and the waveguide pieces', () => {
    const { models } = JSON.parse(readFileSync(PACKED, 'utf8')) as { models: string[] };
    const placed = [gw01, sh02, vt01].flatMap((file) => Object.values((file as unknown as SiteLayout).outside).flatMap((end) => end.model ?? []));
    const pieces = Object.keys(catalog).filter((id) => id.startsWith('wr75-'));

    expect(pieces).toHaveLength(4);
    expect([...new Set([...placed, ...pieces])].filter((id) => !models.includes(id))).toEqual([]);
  });
});

describe('a WR-75 flange', () => {
  it('takes another WR-75 flange', () => {
    expect(canConnect(flange, { ...flange, label: 'Other flange' }).ok).toBe(true);
  });

  it('takes no other connector, even one for the same signal', () => {
    const others = (Object.keys(PORT_NAMES) as ConnectorId[]).filter((id) => id !== 'wr75');
    const taken = others.filter((connector) => (['plug', 'socket', 'none'] as const).some((gender) => canConnect(flange, { ...flange, label: 'Other', connector, gender }).ok));

    expect(others.length).toBeGreaterThan(40);
    expect(taken).toEqual([]);
  });
});
