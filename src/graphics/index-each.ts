import { BufferAttribute, type BufferGeometry } from 'three';

/**
 * Gives a shape without an index one that names its points in order, and returns the shape. The picture is the same.
 * Use it for every shape that an InstancedMesh draws many times: on the OpenGL driver of older Intel Macs, 15,000 copies
 * without an index took 1.2 s to draw, and 0.1 s with one (#496).
 */
export function indexEach<T extends BufferGeometry>(shape: T): T {
  if (shape.getIndex()) return shape;
  const count = shape.getAttribute('position').count;
  const index = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  for (let i = 0; i < count; i++) index[i] = i;
  shape.setIndex(new BufferAttribute(index, 1));

  return shape;
}
