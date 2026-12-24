/**
 * @file open-ports.test - What the exported plan says of ports that stay open, and of a spare that is plugged in
 */
import { describe, expect, it } from 'vitest';
import { exportStationPlan } from '../../src/site3d/editor/station-plan/export-station-plan';
import type { CableLink, SiteLayout } from '../../src/site3d/layout/site-layout';
import { check, vt01 } from './check-station';

const link = (from: string, to: string): SiteLayout => ({ ...vt01, cables: [...vt01.cables, { id: 'link-new', from, to, kind: 'rf', carries: 'rf' } as CableLink] });
const SYNC = { unit: 'spectrum-analyzer', port: 'Sync' };

describe('open ports of the station plan', () => {
  it('lists a port where nothing goes in, with and without a cable, and the check reports the cable', () => {
    const wrong = link('spectrum-analyzer:Sync', 'spectrum-analyzer:Auxiliary IF out');
    for (const layout of [vt01, wrong]) {
      expect(exportStationPlan(layout).open).toContainEqual({ ...SYNC, declared: true });
    }

    const found = (layout: SiteLayout) => check(layout).filter((f) => f.code === 'open-port-linked');
    expect(found(vt01)).toEqual([]);
    expect(found(wrong).map((f) => f.ports)).toEqual([['spectrum-analyzer:Sync']]);
  });

  it('knows the output of a spare LNB that has a cable, and leaves out one on the shelf', () => {
    expect(exportStationPlan(vt01).units.map((u) => u.id)).not.toContain('lnb.spare');

    const plan = exportStationPlan(link('lnb.spare:IF output', 'spectrum-analyzer:RF input'));
    expect(plan.units.find((u) => u.id === 'lnb.spare')?.model).toBe('lnb');
    expect(plan.models.lnb.ports.find((p) => p.id === 'IF output')).toMatchObject({ direction: 'out', ref10MHz: 'needs' });
  });
});
