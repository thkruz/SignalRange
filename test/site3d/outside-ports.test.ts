/** The check knows the connectors at the antenna from the models of the units there: both stations pass, and mistakes are still found */
import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import gw01File from '../../src/site3d/layout/gw-01.json';
import type { CableLink, PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import { validate } from '../../src/site3d/layout/validate';
import vt01File from '../../src/site3d/layout/vt-01.json';

const catalog = catalogFile as unknown as PartsCatalog;
const gw01 = gw01File as unknown as SiteLayout;
const vt01 = vt01File as unknown as SiteLayout;

/** GW-01 with one end of one cable moved */
const moved = (end: string, to: string): SiteLayout => {
  const swap = (ref: string): string => (ref === end ? to : ref);

  return { ...gw01, cables: gw01.cables.map((c: CableLink) => ({ ...c, from: swap(c.from), to: swap(c.to) })) };
};
const found = (layout: SiteLayout): string[] => validate(layout, catalog).map((p) => `${p.code} ${p.subject}`);
const cableAt = (ref: string): string => gw01.cables.find((c) => c.from === ref || c.to === ref)!.id;

describe('connectors outside the rooms', () => {
  it.each([
    ['VT-01', vt01],
    ['GW-01', gw01],
  ])('%s has no problem', (_, layout) => {
    expect(validate(layout, catalog)).toEqual([]);
  });

  it('finds a wrong plug', () => {
    const id = cableAt('@hub:Ethernet');

    expect(found(moved('@hub:Ethernet', '@hub:10 MHz input'))).toContain(`does-not-connect ${id}`);
    expect(found(moved('@ku-buc:RF output', '@ku-lnb:IF output'))).toContain(`does-not-connect ${cableAt('@ku-buc:RF output')}`);
  });

  it('finds a wrong cable where the station data names no connector', () => {
    expect(found(moved('@ku-buc:Supply', '@ku-buc:Monitor and control'))).toContain(`does-not-connect ${cableAt('@ku-buc:Supply')}`);
  });

  it('finds a wrong connector name', () => {
    expect(found(moved('@ku-buc:RF output', '@ku-buc:RF out'))).toContain('missing-port @ku-buc:RF out');
    expect(found(moved('@earth:Ground bar', '@earth:Ground rod'))).toContain('missing-port @earth:Ground rod');
  });
});
