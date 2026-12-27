/**
 * @file gw-01-station.test - Release test: the KLGS connection check finds nothing in the Galway station as designed
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import { placementOf } from '../../src/site3d/cables/placement';
import { routeCables } from '../../src/site3d/cables/route-cables';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import { APPROVED as STATIONS_APPROVED } from '../../src/site3d/editor/station-plan/check-layout';
import { GW01 } from '../../src/site3d/editor/station-plan/gw-01-facts';
import layoutFile from '../../src/site3d/layout/gw-01.json';
import type { PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import { validate } from '../../src/site3d/layout/validate';
import { check, inWords } from './check-station';

const gw01 = layoutFile as unknown as SiteLayout;
const catalog = catalogFile as unknown as PartsCatalog;

const APPROVED = STATIONS_APPROVED['GW-01'];

const key = (f: Finding): string => `${f.code} ${f.ports[0]}`;

describe('the Galway station, as designed', () => {
  const findings = check(gw01, undefined, GW01);

  it('has no error', () => {
    expect(findings.filter((f) => f.severity === 'error').map((f) => inWords(f, gw01))).toEqual([]);
  });

  it('has no warning that is not approved, and no approval left over', () => {
    expect(findings.filter((f) => f.severity === 'warning').map(key)).toEqual(Object.keys(APPROVED));
  });

  it('has facts for every connector at the antenna that a cable goes to', () => {
    const missing = gw01.cables
      .flatMap((c) => [c.from, c.to])
      .filter((ref) => ref.startsWith('@') && ref.includes(':'))
      .filter((ref) => {
        const [unit, port] = ref.slice(1).split(':');

        return !GW01.models[gw01.outside[unit].model ?? unit]?.ports?.some((p) => new RegExp(`^(?:${p.port})$`, 'u').test(port));
      });

    expect(missing).toEqual([]);
  });
});

describe('the Galway layout', () => {
  it('is sound, but for the units at the antenna that have no model yet', () => {
    const open = validate(gw01, catalog).filter((p) => !(p.code === 'missing-port' && p.subject.startsWith('@')));

    expect(open.map((p) => `${p.code} ${p.where}`)).toEqual([]);
  });

  it('has a clear way for every cable', () => {
    const fittings = gw01.fittings ?? { outlets: {}, wallSockets: {}, exits: [] };
    const plan = routeCables({ layout: gw01, placement: placementOf(gw01, catalog), fittings, choices: GW01.choices });

    expect(plan.warnings).toEqual([]);
  });
});
