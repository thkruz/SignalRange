import { thinGlass } from '@app/cctv/scene/load-model';
import { BoxGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';

describe('thinGlass', () => {
  it('turns glass that bends light into a clear pane, and leaves the rest alone', () => {
    const glass = new MeshPhysicalMaterial({ transmission: 1 });
    const wood = new MeshStandardMaterial();
    const model = new Group().add(new Mesh(new BoxGeometry(), [glass, wood]));
    thinGlass(model);
    expect(glass.transmission).toBe(0);
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeLessThan(0.3);
    expect(wood.transparent).toBe(false);
    expect(wood.opacity).toBe(1);
  });
});
