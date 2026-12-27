/**
 * @file gw-01-wrong.test - The Galway station wired wrong on purpose: the KLGS connection check has to see each fault
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/site3d/editor/station-plan/export-station-plan';
import { GW01 } from '../../src/site3d/editor/station-plan/gw-01-facts';
import layoutFile from '../../src/site3d/layout/gw-01.json';
import type { CableLink, SiteLayout } from '../../src/site3d/layout/site-layout';
import { check, inEditor, inWords } from './check-station';

const gw01 = layoutFile as unknown as SiteLayout;

/** Changes the cables that run between two ends; null takes the cable out */
const wired = (...changes: [from: string, to: string, change: Partial<CableLink> | null][]): SiteLayout => {
  const cables = changes.reduce<readonly CableLink[]>((all, [from, to, change]) => {
    const found = gw01.cables.find((c) => c.from === from && c.to === to);
    if (!found) {
      throw new Error(`no cable from ${from} to ${to} in the layout`);
    }

    return change ? all.map((c) => (c.id === found.id ? { ...c, ...change } : c)) : all.filter((c) => c.id !== found.id);
  }, gw01.cables);

  return { ...gw01, cables };
};

/** A finding about a setting names a unit and no port */
const key = (f: Finding): string => `${f.code} ${f.ports[0] ?? f.units[0]}`;

interface Wrong {
  name: string;
  layout?: SiteLayout;
  /** For what the layout does not hold: a setting or a rating */
  alter?: (plan: Plan) => void;
  /** Code and first port of findings the healthy station does not have */
  finds: string[];
}

const WRONG: Wrong[] = [
  {
    name: 'the hub unit is on no supply',
    layout: wired(['ups.A:Switched outlet 1', '@hub:Mains input', null]),
    finds: ['required-port-open hub:Mains input'],
  },
  {
    name: 'the amplifier comes before the upconverter, the fault Vermont had',
    layout: wired(
      ['@hub:Transmit IF out', '@ku-buc:IF input', { to: '@ku-sspa:RF input' }],
      ['@ku-buc:RF output', '@ku-sspa:RF input', { from: '@ku-sspa:RF output', to: '@ku-buc:IF input' }],
      ['@ku-sspa:RF output', '@ku-omt:Transmit port', { from: '@ku-buc:RF output' }]
    ),
    finds: ['signal-class-mismatch hub:Transmit IF out', 'signal-class-mismatch ku-sspa:RF output', 'chain-order ku-sspa:RF output', 'level-over-limit ku-buc:IF input'],
  },
  {
    name: 'the 10 MHz cable to the antenna is lost',
    layout: wired(['gpsdo.A:10 MHz out 3', '@hub:10 MHz input', null]),
    finds: ['required-port-open hub:10 MHz input', 'reference-missing hub:10 MHz input'],
  },
  {
    name: 'the transmit and receive cables to the antenna are swapped',
    layout: wired(
      ['if-hybrid:Combiner output', '@hub:Transmit IF in', { to: '@hub:Receive IF out' }],
      ['@hub:Receive IF out', 'if-filter:Port 1', { from: '@hub:Transmit IF in' }]
    ),
    finds: [
      'output-to-output if-hybrid:Combiner output',
      'no-path hub:Transmit IF in',
      'no-path if-hybrid:Splitter input',
      ...['A', 'B', 'C', 'D'].map((r) => `no-path rx-modem.A:Receiver ${r} input`),
    ],
  },
  {
    name: 'the upconverter runs on the local oscillator of the LNB',
    alter: (plan) => {
      for (const u of plan.units.filter((x) => x.model === 'ku-buc')) {
        u.settings.loMHz = 13100;
      }
    },
    finds: ['setting-out-of-range ku-buc'],
  },
  {
    name: 'the feed is rated for 2 W, less than the amplifier can give',
    alter: (plan) => {
      for (const port of plan.models['ku-feed'].ports) {
        if (port.powerRating) {
          port.powerRating.watts = 2;
        }
      }
    },
    finds: ['rating-below-amplifier ku-feed:Waveguide input'],
  },
  {
    name: 'the amplifier has no 24 V',
    layout: wired(['@hub:24 V out 2', '@ku-sspa:Supply', null]),
    finds: ['required-port-open hub:24 V out 2', 'required-port-open ku-sspa:Supply'],
  },
];

describe('the Galway station, wired wrong', () => {
  const healthy = new Set(check(gw01, undefined, GW01).map(key));

  it.each(WRONG)('$name', ({ layout = gw01, alter, finds }) => {
    const fresh = check(layout, alter, GW01).filter((f) => f.severity !== 'info' && !healthy.has(key(f)));

    expect(fresh.map(key).sort(), fresh.map((f) => inWords(f, layout)).join('\n')).toEqual([...finds].sort());
    if (!alter) {
      expect(inEditor(layout)).toEqual(check(layout, undefined, GW01).map((f) => `${f.severity} ${f.code} ${[...f.ports, ...f.units].join(' ')}`));
    }
  });
});
