import catalogFile from '@app/site3d/catalog/parts-catalog.json';
import { type Connection, canConnect } from '@app/site3d/layout/connect';
import type { PartsCatalog, PortType } from '@app/site3d/layout/site-layout';
import { describe, expect, it } from 'vitest';

const catalog = catalogFile as unknown as PartsCatalog;
const port = (ref: string): PortType => {
  const [model, label] = ref.split(/:(.*)/su);
  const found = catalog[model].ports.find((p) => p.label === label);
  if (!found) throw new Error(`No connector ${ref}`);

  return found;
};
const join = (a: string, b: string): Connection => canConnect(port(a), port(b));

describe('canConnect', () => {
  it.each([
    ['an RS-232 console to Ethernet, though the plug fits', 'net-switch:Console port', 'router:GE 0/0/1', /^A plug would fit, but .* RS-232 .* Ethernet$/u],
    ['a 9-pin serial port to Ethernet', 'rx-modem:Remote control', 'net-switch:Port 1', /^A plug would fit, but .* RS-232 .* Ethernet$/u],
    ['10 MHz to an IF input', 'gpsdo:10 MHz out', 'rx-modem:Receiver A input', /10 MHz reference.*L-band IF/u],
    ['1 PPS to a 10 MHz input', 'gpsdo:1 PPS out', 'ref-switch:Reference input A', /1 PPS pulse.*10 MHz reference/u],
    ['two outputs', 'gpsdo:10 MHz out 1', 'spectrum-analyzer:10 MHz out', /both outputs$/u],
    ['two inputs', 'ref-switch:Reference input A', 'spectrum-analyzer:External reference in', /both inputs$/u],
    ['mains to a network port', 'pdu:Outlet 1', 'net-switch:Port 1', /^No cable has plugs for both/u],
    ['fiber to copper', 'net-switch:Uplink 1', 'router:GE 0/0/1', /^No cable has plugs for both/u],
    ['a connector with nothing to plug in', 'spectrum-analyzer:Sync', 'gpsdo:1 PPS out', /^Nothing is plugged into Sync$/u],
  ])('refuses %s', (_, a, b, reason) => {
    const first = join(a, b);
    expect(first.ok === false && first.reason).toMatch(reason);
    expect(join(b, a).ok).toBe(false);
  });

  it.each([
    ['a mains cord', 'pdu:Outlet 1', 'gpsdo:AC power inlet', ['nema-5-15p', 'iec-c13']],
    ['two different coax plugs', 'gpsdo:10 MHz out 1', 'ref-switch:Reference input A', ['bnc', 'sma']],
    ['the same cable the other way around', 'ref-switch:Reference input A', 'gpsdo:10 MHz out 1', ['sma', 'bnc']],
    ['a console cable with two kinds of plug', 'rx-modem:Remote control', 'router:Console port', ['dsub9', 'rj45']],
    ['a network cable', 'net-switch:Port 1', 'laptop:Ethernet', ['rj45', 'rj45']],
  ])('allows %s and names its plugs', (_, a, b, plugs) => {
    expect(join(a, b)).toEqual({ ok: true, plugs });
  });

  it('allows 75 ohm on 50 ohm with a note', () => {
    expect(join('tx-modem:IF monitor (J13)', 'acu:RF input (J11)')).toMatchObject({ ok: true, plugs: ['sma', 'f'], note: expect.stringContaining('75 ohm') });
  });
});
