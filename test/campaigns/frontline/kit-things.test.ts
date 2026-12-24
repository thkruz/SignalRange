import { frontlineCampaignData } from '@app/campaigns/frontline/campaign-data';
import { connectionPieces, kitConnections } from '@app/campaigns/frontline/site3d/connectors';
import { KIT_THINGS, kitSpots } from '@app/campaigns/frontline/site3d/kit-things';
import { markCorners } from '@app/campaigns/frontline/site3d/overlay';
import { claimFor, claimOf } from '@app/campaigns/frontline/site3d/pick-rules';
import { targetKey } from '@app/campaigns/frontline/site3d/site3d-map';
import { neededThing, placeOf, thingOf } from '@app/campaigns/frontline/step-places';
import type { ObjectiveState } from '@app/objectives/objective-types';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

describe('things of the field kit in the scene', () => {
  it('offers the crate, radio, clipboard and documents inside, and nothing of them outside', () => {
    expect(kitSpots('camp', 'inside', true).map((s) => s.label)).toEqual(['Radio', 'Clipboard', 'Documents', 'Spares crate']);
    expect(kitSpots('camp', 'inside', false).map((s) => s.label)).not.toContain('Documents');
    expect(kitSpots('post', 'inside', true).map((s) => s.label)).toEqual(['Radio', 'Documents', 'Spares crate']);
    expect(kitSpots('camp', 'outside', true)).toEqual([]);
  });

  it('every one of them has a place in the 3D view', () => {
    for (const { id, partIds } of [...kitSpots('camp', 'inside', true), ...kitSpots('post', 'inside', true)]) {
      expect(targetKey(id, partIds[0])).toBe(id);
    }
  });

  it('takes only what lies in the box of the thing out of the larger model', () => {
    const [low, , , , , , , high] = markCorners('camp', 'kit:clipboard');
    const middle = low.map((v, i) => (v + high[i]) / 2);
    const paper = new THREE.PlaneGeometry(0.1, 0.02).translate(middle[0], middle[1], middle[2]);
    const mug = new THREE.PlaneGeometry(0.05, 0.05).translate(middle[0], middle[1], middle[2] - 0.4);
    const item = new THREE.Group().add(new THREE.Mesh(paper, new THREE.MeshBasicMaterial({ name: 'Labels' })), new THREE.Mesh(mug, new THREE.MeshBasicMaterial()));
    const found = connectionPieces(kitConnections('camp')['kit:clipboard'], markCorners('camp', 'kit:clipboard'), new Map([['table-kit', item]]));
    expect(found.get('table-kit')?.getAttribute('position').count).toBe(6);
  });

  it('a piece of the table counts for its own thing only', () => {
    const claims = Object.keys(KIT_THINGS).map(claimOf);
    expect(claimFor({ item: 'table-kit', connector: 'kit:documents' }, claims)).toBe(3);
    expect(claimFor({ item: 'table-kit' }, claims)).toBe(0);
  });
});

describe('where a step happens', () => {
  it('names the side of the tent, and the trip', () => {
    expect(placeOf({ type: 'part-inspected', params: { partId: 'power-strip' } }, false)).toBe('inside the tent');
    expect(placeOf({ id: 'c6:siteChecked:generator', type: 'custom' }, false)).toBe('outside, uses a trip');
    expect(placeOf({ id: 'c6:siteChecked:skylink-cable:dish,skylink-cable:router', type: 'custom' }, false)).toBe('inside and outside, uses a trip');
    expect(placeOf({ id: 'c6:siteChecked:generator', type: 'custom' }, true)).toBeNull();
    expect(placeOf({ id: 'c6:handoverValid:x', type: 'custom' }, true)).toBe('Clipboard > Handover form');
  });

  it('every mission has places, and none names a cause', () => {
    for (const { id, objectives = [] } of frontlineCampaignData.scenarios.filter((s) => /scenario\d/u.test(s.id))) {
      const rows = objectives.flatMap((o) => o.conditions);
      expect(
        rows.some((c) => c.where),
        id
      ).toBe(true);
      expect(rows.filter((c) => /^c6:(?:hypothesis|fault)/u.test(c.id ?? '') && c.where)).toEqual([]);
    }
  });

  it('outlines the thing of the first open row', () => {
    const rows = [
      { type: 'part-inspected', params: { partId: 'power-strip' } },
      { type: 'custom', id: 'c6:siteChecked:skylink-cable:dish' },
    ];
    const state = (done: boolean[], isActive = true): ObjectiveState =>
      ({ isActive, isCompleted: false, objective: { conditions: rows }, conditionStates: done.map((isMaintenanceComplete) => ({ isMaintenanceComplete })) }) as never;
    expect(neededThing([state([false, false])])).toBe('power-strip');
    expect(neededThing([state([true, false])])).toBe(thingOf(rows[1] as never));
    expect(thingOf(rows[1] as never)).toBe('skylink-cable');
    expect(neededThing([state([false, false], false)])).toBeNull();
  });
});
