import { LightShapes, type ShapeToThin, type ThinIndex, type Thinner } from '@app/graphics/light-shapes';
import { BatchedMesh, BoxGeometry, type BufferGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { describe, expect, it } from 'vitest';

class FakeWorker implements Thinner {
  onmessage: Thinner['onmessage'] = null;
  readonly asked: ShapeToThin[] = [];
  isStopped = false;
  postMessage(shape: ShapeToThin): void {
    this.asked.push(shape);
  }
  terminate(): void {
    this.isStopped = true;
  }
  /** Gives back this share of the triangles of the last shape */
  answer(share: number): void {
    const { id, index } = this.asked[this.asked.length - 1];
    const count = Math.floor((index.length * share) / 3) * 3;
    this.onmessage?.({ data: { id, index: index.slice(0, count) } } as MessageEvent<ThinIndex>);
  }
}

function room(): { root: Group; ball: Mesh; twin: Mesh; box: Mesh; worker: FakeWorker; shapes: LightShapes; whole: BufferGeometry } {
  const whole = new SphereGeometry(0.1, 32, 32);
  const [ball, twin, box] = [new Mesh(whole), new Mesh(whole), new Mesh(new BoxGeometry())];
  twin.scale.setScalar(2);
  const root = new Group().add(ball, twin, box);
  root.updateMatrixWorld(true);
  const worker = new FakeWorker();

  return { root, ball, twin, box, worker, whole, shapes: new LightShapes(root, () => worker) };
}

describe('LightShapes', () => {
  it('asks for nothing until fewer triangles are wanted', () => {
    const { shapes, worker } = room();
    shapes.use(false);
    expect(worker.asked).toHaveLength(0);
  });

  it('draws every copy with fewer triangles and goes back to the whole shape', () => {
    const { shapes, worker, ball, twin, box, whole } = room();
    const plain = box.geometry;
    shapes.use(true);
    expect(ball.geometry).toBe(whole);
    worker.answer(0.5);
    expect(ball.geometry.index?.count).toBeLessThanOrEqual((whole.index?.count ?? 0) / 2);
    expect(ball.geometry.getAttribute('position')).toBe(whole.getAttribute('position'));
    expect(twin.geometry).toBe(ball.geometry);
    expect(box.geometry).toBe(plain);
    expect(worker.isStopped).toBe(true);
    shapes.use(false);
    expect([ball.geometry, twin.geometry]).toEqual([whole, whole]);
    shapes.use(true);
    expect(ball.geometry).not.toBe(whole);
    expect(worker.asked).toHaveLength(1);
  });

  it('lets a surface move one millimeter where the largest copy stands', () => {
    const { shapes, worker } = room();
    shapes.use(true);
    expect(worker.asked[0].error).toBeCloseTo(0.0005);
  });

  it('keeps a shape that would hardly get lighter, and one that was replaced', () => {
    const a = room();
    a.shapes.use(true);
    a.worker.answer(0.9);
    expect(a.ball.geometry).toBe(a.whole);
    const b = room();
    b.shapes.use(true);
    const other = new BoxGeometry();
    b.ball.geometry = other;
    b.worker.answer(0.5);
    expect(b.ball.geometry).toBe(other);
  });

  it('uses the whole shape when the answer comes after the wish has gone', () => {
    const { shapes, worker, ball, whole } = room();
    shapes.use(true);
    shapes.use(false);
    worker.answer(0.5);
    expect(ball.geometry).toBe(whole);
  });

  it('stops the worker when the room closes', () => {
    const { shapes, worker } = room();
    shapes.use(true);
    shapes.dispose();
    expect(worker.isStopped).toBe(true);
  });

  it('leaves parts that are drawn together alone', () => {
    const ball = new SphereGeometry(0.1, 32, 32);
    const together = new BatchedMesh(2, 5000, 21000, new MeshBasicMaterial());
    together.addInstance(together.addGeometry(ball));
    const worker = new FakeWorker();
    new LightShapes(new Group().add(together), () => worker).use(true);
    expect(worker.asked).toHaveLength(0);
  });
});
