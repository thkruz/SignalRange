import { CardWatch } from '@app/graphics/card-watch';
import { PictureSize } from '@app/graphics/picture-size';
import type { WebGLRenderer } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

it('tells how long the card needed, also while it is still busy, and forgets the time a page was away', () => {
  let isDone = false;
  const gl = {
    SYNC_STATUS: 1,
    UNSIGNALED: 2,
    SYNC_GPU_COMMANDS_COMPLETE: 3,
    fenceSync: vi.fn(() => ({})),
    flush: vi.fn(),
    deleteSync: vi.fn(),
    getSyncParameter: () => (isDone ? 4 : 2),
  };
  const card = new CardWatch(gl as unknown as WebGL2RenderingContext);
  expect(card.read(0)).toBe(0);
  card.drawn(0);
  card.drawn(16);
  expect(gl.fenceSync).toHaveBeenCalledTimes(1);
  expect(card.read(80)).toBe(80);
  isDone = true;
  expect(card.read(160)).toBe(160);
  card.drawn(160);
  expect(card.read(176)).toBe(16);
  isDone = false;
  card.drawn(176);
  expect(card.read(60_000)).toBe(0);
  expect(gl.deleteSync).toHaveBeenCalledTimes(3);
});

it('makes the buffers of a picture once for each change', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  const canvas = { width: 0, height: 0 };
  const setDrawingBufferSize = vi.fn((w: number, h: number, r: number) => Object.assign(canvas, { width: Math.floor(w * r), height: Math.floor(h * r) }));
  const setSize = vi.fn();
  const size = new PictureSize({ domElement: canvas, setDrawingBufferSize } as unknown as WebGLRenderer, { setPixelRatio: vi.fn(), setSize } as unknown as EffectComposer);
  size.resize(1440, 831);
  expect(size.fit()).toBe(true);
  expect(setSize).toHaveBeenLastCalledWith(2532, 1461);
  size.resize(1440, 831);
  expect(size.fit()).toBe(false);
  size.rescale(0.8);
  size.fit();
  expect(setSize).toHaveBeenLastCalledWith(2025, 1168);
  expect(setSize).toHaveBeenCalledTimes(2);
  expect(setDrawingBufferSize).toHaveBeenCalledTimes(2);
});
