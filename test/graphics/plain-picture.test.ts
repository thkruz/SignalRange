import { PRESETS } from '@app/graphics/graphics-settings';
import { drawWith, drawWithout, sizeShadows } from '@app/graphics/plain-picture';
import { DirectionalLight, Object3D, Scene, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { expect, it, vi } from 'vitest';

it('turns the glow off and on, and makes the buffers anew only when their edges change', () => {
  const renderTarget1 = new WebGLRenderTarget(4, 4, { samples: 4 });
  const renderTarget2 = renderTarget1.clone();
  const glow = new UnrealBloomPass(new Vector2(4, 4), 1, 1, 1);
  const other = { enabled: true };
  const composer = { passes: [other, glow], renderTarget1, renderTarget2 } as unknown as EffectComposer;
  const freed = vi.fn();
  for (const target of [renderTarget1, renderTarget2]) target.addEventListener('dispose', freed);
  drawWith(composer, PRESETS.high);
  expect(freed).not.toHaveBeenCalled();
  drawWith(composer, PRESETS.medium);
  drawWith(composer, PRESETS.medium);
  expect([glow.enabled, other.enabled, renderTarget1.samples, renderTarget2.samples]).toEqual([false, true, 2, 2]);
  expect(freed).toHaveBeenCalledTimes(2);
  drawWith(composer, { glow: false, edges: 0 });
  expect([renderTarget1.samples, renderTarget2.samples]).toEqual([0, 0]);
  drawWith(composer, PRESETS.high);
  expect([glow.enabled, renderTarget1.samples]).toEqual([true, 4]);
});

it('sizes shadow pictures from the size each light began with, and never above the limit', () => {
  const renderer = { capabilities: { maxTextureSize: 16384 }, shadowMap: { needsUpdate: false } } as unknown as WebGLRenderer;
  const sun = new DirectionalLight();
  const lamp = new DirectionalLight();
  sun.shadow.mapSize.setScalar(8192);
  lamp.shadow.mapSize.setScalar(2048);
  const scene = new Scene().add(sun, lamp);
  const sizes = (): number[] => [sun.shadow.mapSize.x, lamp.shadow.mapSize.y];
  expect(sizeShadows(renderer, scene, 1)).toBe(false);
  expect(renderer.shadowMap.needsUpdate).toBe(false);
  const freed = vi.fn();
  sun.shadow.map = Object.assign(new WebGLRenderTarget(4, 4), { dispose: freed });
  expect(sizeShadows(renderer, scene, 0.5)).toBe(true);
  expect(sizes()).toEqual([4096, 1024]);
  expect(freed).toHaveBeenCalled();
  expect([sun.shadow.map, renderer.shadowMap.needsUpdate]).toEqual([null, true]);
  sizeShadows(renderer, scene, 2);
  expect(sizes()).toEqual([8192, 4096]);
  sizeShadows(renderer, scene, 1);
  expect(sizes()).toEqual([8192, 2048]);
});

it('keeps smaller shadow pictures from striping what throws them', () => {
  const renderer = { capabilities: { maxTextureSize: 16384 }, shadowMap: { needsUpdate: false } } as unknown as WebGLRenderer;
  const sun = new DirectionalLight();
  sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow, { bias: -0.25, normalBias: 0.5 });
  const scene = new Scene().add(sun);
  const biases = [0.5, 2, 0.5, 1].map((factor) => {
    sizeShadows(renderer, scene, factor);
    return [sun.shadow.bias, sun.shadow.normalBias];
  });
  expect(biases).toEqual([
    [-0.5, 1],
    [-0.25, 0.5],
    [-0.5, 1],
    [-0.25, 0.5],
  ]);
});

it('leaves shadows for later while something that throws them is hidden', () => {
  const renderer = { shadowMap: { needsUpdate: true } } as unknown as WebGLRenderer;
  const [wall, away] = [new Object3D(), new Object3D()];
  away.visible = false;
  const state = (): boolean[] => [renderer.shadowMap.needsUpdate, wall.visible, away.visible];
  let during: boolean[] = [];
  drawWithout(renderer, [wall, away], () => {
    during = state();
  });
  expect(during).toEqual([false, false, false]);
  expect(state()).toEqual([true, true, false]);
});
