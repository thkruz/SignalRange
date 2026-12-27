import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import { canConnect as connect, type PortFacts } from '@app/site3d/layout/connect';
import gw01 from '@app/site3d/layout/gw-01.json';
import type { PartsCatalog, PortRef, SiteLayout } from '@app/site3d/layout/site-layout';
import { portType } from '@app/site3d/layout/transform';

const catalog = catalogFile as unknown as PartsCatalog;
const layout = gw01 as unknown as SiteLayout;

const port = (ref: PortRef): PortFacts => {
  const found = portType(layout, catalog, ref);
  if (!found) {
    throw new Error(`no port ${ref}`);
  }

  return found;
};
const of = (model: string, label: string): PortFacts => catalog[model].ports.find((p) => p.label === label) as PortFacts;
const plugs = (a: PortFacts, b: PortFacts): readonly string[] | string => {
  const result = connect(a, b);

  return result.ok ? result.plugs : result.reason;
};

describe('the power cords of Galway', () => {
  it('join the wall, the battery backup, the strips and the units', () => {
    expect(plugs(port('room:Overhead outlets'), port('ups.A:Input cord'))).toEqual(['bs-1363', 'iec-c19']);
    expect(plugs(port('ups.A:Outlet 1'), port('pdu.A:Input cord'))).toEqual(['iec-c14', 'iec-c13']);
    expect(plugs(port('pdu.A:Outlet 1'), port('gpsdo.A:AC power inlet'))).toEqual(['iec-c14', 'iec-c13']);
    expect(plugs(port('room:Overhead outlets'), port('pdu.B:Input cord'))).toEqual(['bs-1363', 'iec-c13']);
    expect(plugs(port('room:Desk power outlets'), port('laptop:USB-C port 1'))).toEqual(['bs-1363', 'usb-c']);
  });

  it('have no place for a US plug in a wall outlet', () => {
    for (const [model, label] of [
      ['ups', 'Input cord'],
      ['pdu', 'Input cord'],
      ['ats', 'Input cord A'],
    ]) {
      expect(connect(port('room:Overhead outlets'), of(model, label)).ok).toBe(false);
    }
  });

  it('do not put mains from a Galway unit on a US cord', () => {
    expect(connect(port('ups.A:Outlet 1'), of('pdu', 'Input cord')).ok).toBe(false);
    expect(connect(of('ups', 'Switched outlet 1'), port('pdu.A:Input cord')).ok).toBe(false);
  });

  it('name plugs and never a voltage', () => {
    const refused = [
      connect(port('room:Overhead outlets'), of('ups', 'Input cord')),
      connect(port('ups.A:Outlet 1'), of('pdu', 'Input cord')),
      connect(port('ups.A:Outlet 1'), port('pdu.A:Outlet 1')),
      connect(port('ups.A:Outlet 1'), port('router:GE 0/0/1')),
      connect(port('gpsdo.A:AC power inlet'), port('router:GE 0/0/1')),
      connect(port('gpsdo.A:AC power inlet'), port('pdu.A:Input cord')),
    ];
    for (const result of refused) {
      expect(result.ok ? '' : result.reason).not.toMatch(/\d ?V\b|volt/iu);
    }
    for (const model of ['ups-230', 'ats-230', 'pdu-230']) {
      expect(JSON.stringify(catalog[model])).not.toMatch(/\d ?V\b|volt|mains-120|nema/iu);
    }
  });

  it('use no part of the US power units', () => {
    const models = [...layout.racks.flatMap((r) => r.units), ...layout.items].map((p) => p.model);
    expect(models.filter((m) => ['ups', 'ats', 'pdu'].includes(m))).toEqual([]);
  });
});
