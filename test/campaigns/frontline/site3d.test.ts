import { alongPath, inFrame, lookPose, standPose, turned, viewProjection, walk } from '@app/campaigns/frontline/site3d/camera';
import { cablePath, closeupPose, doorWalk, entryShare, harmSpot, indoors, viewPose } from '@app/campaigns/frontline/site3d/overlay';
import { clipToFrame, convexHull, outlineOf, polygonArea, polygonCentre, projectPoint, visibleRun } from '@app/campaigns/frontline/site3d/projection';
import { Site3dStage } from '@app/campaigns/frontline/site3d/site3d-stage';
import { siteStateOf } from '@app/campaigns/frontline/site3d/site3d-state';
import { morphInto } from '@app/physical/ui/plant-svg';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

const ASPECT = 16 / 9;

describe('camera and projection', () => {
  it('projects like a three.js camera', () => {
    const pose = standPose([1, 2, 5], [-1, 0.5, -2], 50, ASPECT);
    const camera = new PerspectiveCamera(pose.fov, ASPECT, 0.05, 1000);
    camera.position.set(...pose.from);
    camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const seen = new Vector3(0.4, 1.1, -3).project(camera);
    const [x, y] = projectPoint(viewProjection(pose, ASPECT), [0.4, 1.1, -3])!;
    expect(x).toBeCloseTo(seen.x * 0.5 + 0.5, 4);
    expect(y).toBeCloseTo(0.5 - seen.y * 0.5, 4);
  });

  it('puts the target in the middle and hides what is behind the eye', () => {
    const pose = lookPose([0, 1, 0], [0, 0.3, 1], 0.5, ASPECT);
    const m = viewProjection(pose, ASPECT);
    expect(projectPoint(m, [0, 1, 0])![0]).toBeCloseTo(0.5, 5);
    expect(projectPoint(m, [0, 1, 0])![1]).toBeCloseTo(0.5, 5);
    expect(projectPoint(m, [0, 1, 50])).toBeNull();
  });

  it('keeps the target centered while the player drags around it', () => {
    const pose = turned(lookPose([0, 1, 0], [0, 0.3, 1], 0.5, ASPECT), 0.4, 0.1);
    const [x, y] = projectPoint(viewProjection(pose, ASPECT), [0, 1, 0])!;
    expect(x).toBeCloseTo(0.5, 4);
    expect(y).toBeCloseTo(0.5, 4);
  });

  it('walks from the first pose to the last', () => {
    const [a, b] = [standPose([0, 1.6, 5], [0, 1, 0], 50, ASPECT), standPose([2, 1.6, -3], [0, 1, 0], 56, ASPECT)];
    const way = walk(a, b, [[0, 1.6, 1]]);
    expect(way.seconds).toBeGreaterThan(0);
    way.at(0).from.forEach((v, i) => expect(v).toBeCloseTo(a.from[i], 4));
    way.at(1).from.forEach((v, i) => expect(v).toBeCloseTo(b.from[i], 4));
    expect(way.at(1).fov).toBeCloseTo(b.fov, 4);
  });

  it('measures and clips outlines', () => {
    const hull = convexHull([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0.5, 0.5],
    ]);
    expect(hull).toHaveLength(4);
    expect(polygonArea(hull)).toBeCloseTo(1);
    expect(polygonCentre(hull)[0]).toBeCloseTo(0.5);
    expect(
      polygonArea(
        clipToFrame([
          [-1, 0],
          [0.5, 0],
          [0.5, 1],
          [-1, 1],
        ])
      )
    ).toBeCloseTo(0.5);
  });

  it('gives a far-away object an outline large enough to click, and none behind the eye', () => {
    const m = viewProjection(standPose([0, 1, 0], [0, 1, -10], 50, ASPECT), ASPECT);
    expect(
      outlineOf(
        m,
        [
          [0, 1, -60],
          [0.01, 1, -60],
          [0, 1.01, -60],
        ],
        ASPECT
      )
    ).not.toBeNull();
    expect(
      outlineOf(
        m,
        [
          [0, 1, 9],
          [0.1, 1, 9],
          [0, 1.1, 9],
        ],
        ASPECT
      )
    ).toBeNull();
  });

  it('finds the part of a cable that is in the picture', () => {
    const m = viewProjection(standPose([0, 1, 0], [0, 1, -10], 50, ASPECT), ASPECT);
    const run = visibleRun(m, [
      [0, 1, 5],
      [0, 1, -5],
      [1, 1, -5],
      [90, 1, -5],
    ])!;
    expect([run.from, run.to].every((v) => v >= 0)).toBe(true);
    expect(run.points).toHaveLength(2);
  });

  it('finds a place along a path', () => {
    expect(
      alongPath(
        [
          [0, 0, 0],
          [1, 0, 0],
          [1, 0, 3],
        ],
        0.5
      ).at
    ).toEqual([1, 0, 1]);
  });
});

describe('the modeled sites', () => {
  it('knows the tent and walks through its door only when changing sides', () => {
    const [inside, outside] = [viewPose('inside', ASPECT).from, viewPose('outside', ASPECT).from];
    expect(indoors(inside)).toBe(true);
    expect(indoors(outside)).toBe(false);
    expect(doorWalk(inside, outside)).toHaveLength(2);
    expect(doorWalk(outside, inside)).toEqual(doorWalk(inside, outside).reverse());
    expect(doorWalk(outside, outside)).toEqual([]);
  });

  it.each(['camp', 'post'] as const)('has both cables on the %s site, and frames damage on them', (mode) => {
    for (const cable of ['skylink-cable', 'vsat-ifl']) {
      expect(cablePath(mode, cable).length).toBeGreaterThan(3);
      expect(entryShare(mode, cable)).toBeGreaterThan(0);
      const harm = { cable, kind: 'nick' as const, share: 0.7 };
      const pose = closeupPose(mode, cable as Parameters<typeof closeupPose>[1], null, () => [], [harm], ASPECT)!;
      const seen = projectPoint(viewProjection(pose, ASPECT), harmSpot(mode, harm).at)!;
      expect(inFrame(seen, 0.2)).toBe(true);
    }
  });
});

describe('without 3D graphics', () => {
  it('stays idle so that the painted views are used', () => {
    expect(Site3dStage.supported()).toBe(false);
    Site3dStage.getInstance().load('camp', { weather: 'clear', missing: [], crust: [], drops: [], harm: [], snow: [], net: [], dark: [] });
    expect(Site3dStage.getInstance().isLoading('camp')).toBe(false);
    expect(Site3dStage.getInstance().isReady('camp')).toBe(false);
  });
});

describe('morphInto', () => {
  it('moves shapes in place, so focus is not lost while the camera moves', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = '<g data-hotspot="a" tabindex="0"><circle r="1"></circle></g>';
    document.body.append(svg);
    const g = svg.querySelector<SVGGElement>('[data-hotspot]')!;
    g.focus();
    morphInto(svg, '<svg><g data-hotspot="a" tabindex="0"><circle r="2"></circle></g><g data-hotspot="b"></g></svg>');
    expect(svg.querySelector('[data-hotspot="a"]')).toBe(g);
    expect(document.activeElement).toBe(g);
    expect(g.querySelector('circle')!.getAttribute('r')).toBe('2');
    expect(svg.children).toHaveLength(2);
    svg.remove();
  });
});

describe('siteStateOf', () => {
  it('shows the numbers of the plant on the power station', () => {
    const plant = {
      getCableState: () => null,
      getWeather: () => 'clear',
      getTargetTraits: () => ({}),
      getConnectorState: () => null,
      isFaultActive: () => false,
      getPartState: () => ({ lit: true }),
      getPowerReadings: () => ({ socWh: { 'power-station': 421 }, capacityWh: { 'power-station': 1000 }, chargeW: 0, totalDrawW: 164.6 }),
    } as unknown as Parameters<typeof siteStateOf>[0];
    expect(siteStateOf(plant).power).toEqual({ pct: 42, inW: 0, outW: 165 });
  });
});
