import { BoxGeometry, Group, type Material, Mesh, MeshStandardMaterial, Raycaster, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cableName } from '../cable-names';
import { areCablesRouted } from '../cable-switch';
import { StationCables } from '../station-cables';
import { catalog, loadVt01 } from './vt01';

vi.mock('../cable-flags', async (original) => ({
  ...(await original<object>()),
  createFlagText: () => ({ material: new MeshStandardMaterial(), place: () => [0, 0, 1, 1] }),
}));

const materials = new Proxy({} as Record<string, Material>, { get: (_, name) => new MeshStandardMaterial({ name: String(name) }) });

describe('the cables of the station in its rooms', () => {
  let cables: StationCables;
  const room = new Group();
  const { station, input } = loadVt01();
  /** From 30 cm away, at the middle of a long piece of the cable */
  const at = (id: string, from: Vector3): Raycaster => {
    const run = cables.plan.cables.find((c) => c.id === id)!;
    const points = [...run.runs].sort((x, y) => y.points.length - x.points.length)[0].points.map((p) => new Vector3(...p));
    const [a, b] = points
      .slice(1)
      .map((p, i) => [points[i], p])
      .sort((x, y) => y[0].distanceTo(y[1]) - x[0].distanceTo(x[1]))[0];
    const middle = a.clone().lerp(b, 0.5);

    return new Raycaster(middle.clone().addScaledVector(from, 0.3), from.clone().negate());
  };

  beforeEach(() => {
    cables = new StationCables(station, input(station).choices ?? {}, materials, () => undefined);
    room.add(cables.meshes.group);
  });
  afterEach(() => {
    cables.meshes.dispose();
    room.clear();
  });

  it('names a cable and both its ends, and lights it', () => {
    const before = cables.meshes.group.children.length;
    const chosen = cables.choose(at('link-58', new Vector3(0, 1, 0)), room);
    expect(chosen).toEqual({ name: 'Receive coax', from: 'Analyzer input selector, Common output', to: 'Spectrum analyzer, RF input' });
    expect(cables.meshes.group.children.length).toBe(before + 1);
  });

  it('does not name a cable behind something solid', () => {
    const ray = at('link-58', new Vector3(0, 1, 0));
    const lid = new Mesh(new BoxGeometry(0.2, 0.01, 0.2), new MeshStandardMaterial());
    lid.position.copy(ray.ray.at(0.1, new Vector3()));
    lid.updateMatrixWorld();
    room.add(lid);
    expect(cables.choose(ray, room)).toBeUndefined();
    lid.material.transparent = true;
    expect(cables.choose(ray, room)).toBeDefined();
  });

  it('has readable names for both ends of every cable', () => {
    for (const { id } of station.cables) {
      const { from, to } = cableName(station, catalog, id)!;
      for (const end of [from, to]) expect(end).toMatch(/^[A-Z0-9][^@:]*$/u);
    }
  });

  it('is replaced by the cables of the room models with one cookie', () => {
    expect(areCablesRouted('')).toBe(true);
    expect(areCablesRouted('sr-start=seated; sr-cables=model')).toBe(false);
  });
});
