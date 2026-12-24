/**
 * @file vt-01-wrong.test - The Vermont station wired wrong on purpose: the KLGS connection check has to see each fault
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/site3d/editor/station-plan/export-station-plan';
import type { CableLink, SiteLayout } from '../../src/site3d/layout/site-layout';
import { check, inEditor, inWords, vt01 } from './check-station';

const cable = (id: string): CableLink => {
  const found = vt01.cables.find((c) => c.id === id);
  if (!found) {
    throw new Error(`no cable ${id} in the layout`);
  }

  return found;
};
const without = (...ids: string[]): SiteLayout => {
  ids.forEach(cable);

  return { ...vt01, cables: vt01.cables.filter((c) => !ids.includes(c.id)) };
};
const changed = (changes: Record<string, Partial<CableLink>>): SiteLayout => {
  Object.keys(changes).forEach(cable);

  return { ...vt01, cables: vt01.cables.map((c) => ({ ...c, ...changes[c.id] })) };
};
/** Takes out the pad between two cables and runs the first on to where the second went */
const bypass = (into: string, outOf: string): SiteLayout => ({
  ...vt01,
  cables: without(outOf).cables.map((c) => (c.id === into ? { ...c, to: cable(outOf).to, joined: undefined } : c)),
});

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

const CONTACT = 'dummy-load:Over-temperature contact';
const WRONG: Wrong[] = [
  { name: 'a unit loses its bond to the rack bar', layout: without('link-196'), finds: ['required-port-open agc:Ground stud'] },
  { name: 'a rack bar loses its conductor to the room', layout: without('link-207'), finds: ['required-port-open rack-bond-bar.1:Conductor lug'] },
  { name: 'the LNB plate loses its bond', layout: without('link-209'), finds: ['required-port-open lnb-plate:Ground stud'] },
  { name: 'an output sample is left without its termination', layout: without('link-210'), finds: ['port-open hpa.A:RF output sample (J10)'] },
  { name: 'the load contact cable to one amplifier is lost', layout: without('link-33'), finds: [`required-link-missing ${CONTACT}`] },
  { name: 'both load contact cables are lost', layout: without('link-33', 'link-37'), finds: [`required-port-open ${CONTACT}`] },
  { name: 'the pad ahead of amplifier A is left out', layout: bypass('link-10', 'link-11'), finds: ['level-over-limit hpa.A:RF input (J7)'] },
  { name: 'the LNB plate loses its reference', layout: without('link-71'), finds: ['reference-missing lnb-plate:10 MHz input'] },
  {
    name: 'the converters are set to a local oscillator out of range',
    alter: (plan) => {
      for (const u of plan.units.filter((x) => x.model === 'rack-buc')) {
        u.settings.loMHz = 8000;
      }
    },
    finds: ['setting-out-of-range rack-buc.A', 'setting-out-of-range rack-buc.B'],
  },
  { name: 'an IF cable is the wrong type', layout: changed({ 'link-9': { kind: 'lan' } }), finds: ['signal-class-mismatch splitter-2way:Output 1'] },
  {
    name: 'the dummy load is a 500 W one',
    alter: (plan) => {
      for (const port of plan.models['dummy-load'].ports) {
        if (port.powerRating) {
          port.powerRating.watts = 500;
        }
      }
    },
    finds: ['rating-below-limit dummy-load:Waveguide input'],
  },
  {
    name: 'the converter output and its sample are swapped at the splitter cable',
    layout: changed({ 'link-9': { to: cable('link-12').to }, 'link-12': { to: cable('link-9').to } }),
    finds: ['chain-order rack-buc.A:RF sample output', 'frequency-range-mismatch loop-translator:RF input A'],
  },
  {
    name: 'the IF goes into the amplifier without the converter',
    layout: changed({ 'link-9': { to: 'hpa.A:RF input (J7)' }, 'link-10': { from: 'splitter-2way:Output 1' } }),
    finds: ['frequency-range-mismatch hpa.A:RF input (J7)', 'required-port-open rack-buc.A:IF input'],
  },
  {
    name: 'an LNB and the common output are swapped on the plate',
    layout: changed({ 'link-41': { to: '@lnb-plate:IF common output' }, 'link-44': { from: '@lnb-plate:IF input A' } }),
    finds: ['output-to-output lnb.A:IF output', 'no-path rx-modem.A:Receiver A input'],
  },
  { name: 'the LNB plate loses its control and power cable', layout: without('link-74'), finds: ['dc-supply-missing lnb-plate:Control and power'] },
  { name: 'the waveguide switch loses its control cable', layout: without('link-73'), finds: ['required-port-open wg-switch:Control connector'] },
  { name: 'the alarm of amplifier A is not wired', layout: without('link-75'), finds: ['required-link-missing hpa.A:Discrete control (J1)'] },
  { name: 'the dummy load is off the switch', layout: without('link-25'), finds: ['required-port-open dummy-load:Waveguide input'] },
  { name: 'an amplifier loses its bond', layout: without('link-156'), finds: ['required-port-open hpa.A:Ground stud'] },
  { name: 'a modem loses its reference', layout: without('link-64'), finds: ['required-port-open tx-modem.1:External reference in (J3)'] },
];

const healthy = new Set(check(vt01).map(key));

describe('the Vermont station, wired wrong', () => {
  it.each(WRONG)('$name', ({ layout, alter, finds }) => {
    const station = layout ?? vt01;
    const fresh = check(station, alter).filter((f) => f.severity !== 'info' && !healthy.has(key(f)));

    expect(fresh.map(key), fresh.map((f) => inWords(f, station)).join('\n')).toEqual(expect.arrayContaining(finds));
    if (!alter) {
      expect(inEditor(station)).toEqual(check(station).map((f) => `${f.severity} ${f.code} ${[...f.ports, ...f.units].join(' ')}`));
    }
  });
});
