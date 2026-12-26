import { indexEach } from '@app/graphics/index-each';
import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three';
import { expect, it } from 'vitest';

const plain = (points: number): BufferGeometry => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points * 3), 3));

it('names the points of a shape in their order, with wide numbers only for a large shape', () => {
  expect([...(indexEach(plain(6)).getIndex()?.array ?? [])]).toEqual([0, 1, 2, 3, 4, 5]);
  expect(indexEach(plain(65535)).getIndex()?.array).toBeInstanceOf(Uint16Array);
  const large = indexEach(plain(65538)).getIndex()?.array;
  expect(large).toBeInstanceOf(Uint32Array);
  expect(large?.at(-1)).toBe(65537);
});

it('leaves a shape that has an index as it is', () => {
  const box = new BoxGeometry();
  const index = box.getIndex();
  expect(indexEach(box).getIndex()).toBe(index);
});
