/**
 * @file station-check.test - What the level editor says of a station: the findings of the KLGS check, each with its place
 */
import { readdirSync, readFileSync } from 'node:fs';
import { addCable, removeCable } from '@app/site3d/editor/session';
import { checkLayout, problemOf, refIn, valuesText } from '@app/site3d/editor/station-plan/check-layout';
import { applyPatch, checkStation, readStationPlan, type StationFinding } from '@klgs/station-plan';
import { describe, expect, it, vi } from 'vitest';
import { placementOf } from '../../src/site3d/cables/placement';
import { CableRouter, routeCables } from '../../src/site3d/cables/route-cables';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '../../src/site3d/layout/site-layout';
import layoutFile from '../../src/site3d/layout/vt-01.json';
import choicesFile from '../../src/site3d/layout/vt-01-cables.json';

const catalog = catalogFile as unknown as PartsCatalog;
const vt01 = layoutFile as unknown as SiteLayout;

// Lays or checks a whole station: over the usual 5 s on a busy machine
vi.setConfig({ testTimeout: 60_000 });

describe('the station check of the level editor', () => {
  it('finds a receiver input that an edit overloads', () => {
    const IN = 'rx-modem.A:Receiver A input';
    expect(checkLayout(vt01, catalog).filter((p) => p.severity === 'error')).toEqual([]);

    // The transmit side goes straight into the receiver, without the level control in between
    const freed = vt01.cables.filter((c) => c.to === IN || c.from === 'if-hybrid:Combiner output').reduce((l, c) => removeCable(l, c.id), vt01);
    const joined = addCable(freed, catalog, 'if-hybrid:Combiner output', IN);
    if (joined.ok === false) {
      throw new Error(joined.why);
    }
    const found = checkLayout(joined.layout, catalog).find((p) => p.code === 'level-over-limit' && p.refs[0] === IN);

    expect(found).toMatchObject({ severity: 'error', cables: expect.arrayContaining([joined.id]) });
    expect(found?.approved).toBeUndefined();
    expect(found?.text).toMatch(/^Receive modem \(rx-modem\.A\), Receiver A input: The highest level .* \(worst -?[\d.]+ dBm, limit -10 dBm/u);
  });

  it('marks the warnings that are approved, and no other finding', () => {
    const found = checkLayout(vt01, catalog);
    const warnings = found.filter((p) => p.severity === 'warning');

    expect(warnings).toHaveLength(5);
    expect(warnings.every((p) => p.approved)).toBe(true);
    expect(found.filter((p) => p.approved && p.severity !== 'warning')).toEqual([]);
  });

  it('does not approve an error that has the place of an approved warning', () => {
    const [warning] = checkStation(readStationPlan(readReference('c-band-reference.station.json'))).filter((f) => f.code === 'rating-below-amplifier');
    const at = { ...warning, ports: ['omt:Transmit port'] };

    expect(problemOf(at, vt01, catalog).approved).toBeTruthy();
    expect(problemOf({ ...at, severity: 'error' }, vt01, catalog).approved).toBeUndefined();
  });

  it('gives the same findings with the cable lengths that the room has laid', () => {
    const input = { layout: vt01, placement: placementOf(vt01, catalog), fittings: vt01.fittings ?? { outlets: {}, wallSockets: {}, exits: [] }, choices: choicesFile as never };
    const lengths = new Map(new CableRouter().settle(input).cables.map((c) => [c.id, c.lengthM]));

    expect(lengths).toEqual(new Map(routeCables(input).cables.map((c) => [c.id, c.lengthM])));
    expect(checkLayout(vt01, catalog, lengths)).toEqual(checkLayout(vt01, catalog));
  });

  it('says so when it cannot check a station', () => {
    expect(checkLayout({ ...vt01, station: 'XX-01' }, catalog)).toMatchObject([{ severity: 'error', code: 'not-checked' }]);
    const twice = { ...vt01, cables: [...vt01.cables, vt01.cables[0]] };
    expect(checkLayout(twice, catalog)[0]).toMatchObject({ severity: 'error' });
  });

  it('writes an end outside the rooms as the layout does, and numbers with their unit', () => {
    expect(refIn(vt01, 'lnb-plate:Ground stud')).toBe('@lnb-plate:Ground stud');
    expect(refIn(vt01, 'agc:Ground stud')).toBe('agc:Ground stud');
    expect(valuesText({ worstDbm: 1.234, signalMHz: [950, 1750], ratingW: 5, limitLevel: 'x', assumed: [{ link: 'a' }] })).toBe(
      'worst 1.23 dBm, signal 950 to 1750 MHz, rating 5 W'
    );
  });
});

/** The reference station of KLGS and its faulty versions, each with the findings KLGS expects */
const FOLDER = 'lib/klgs/packages/station-plan/test/reference-station/';
function readReference(name: string): unknown {
  return JSON.parse(readFileSync(`${FOLDER}${name}`, 'utf8'));
}

describe('the faulty example stations of KLGS', () => {
  const station = readStationPlan(readReference('c-band-reference.station.json'));

  it.each(readdirSync(`${FOLDER}wrong`))('%s: the editor lists what KLGS expects', (file) => {
    const patch = readReference(`wrong/${file}`) as { expect: Pick<StationFinding, 'code' | 'severity' | 'ports' | 'units'>[] };
    const findings = checkStation(applyPatch(station, patch));
    const listed = findings.map((f) => problemOf(f, vt01, catalog));

    expect(listed.map((p) => [p.severity, p.code])).toEqual(findings.map((f) => [f.severity, f.code]));
    for (const e of patch.expect) {
      for (const place of e.ports.length > 0 ? e.ports : e.units) {
        expect(
          listed.some((p) => p.severity === e.severity && p.code === e.code && p.refs.some((ref) => ref.replace(/^@/u, '') === place)),
          `${e.code} ${place}`
        ).toBe(true);
      }
    }
  });
});
