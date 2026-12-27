import { drawPlain } from '@app/graphics/plain-picture';
import { Vector2, WebGLRenderTarget } from 'three';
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
  drawPlain(composer, false);
  expect(freed).not.toHaveBeenCalled();
  drawPlain(composer, true);
  drawPlain(composer, true);
  expect([glow.enabled, other.enabled, renderTarget1.samples, renderTarget2.samples]).toEqual([false, true, 2, 2]);
  expect(freed).toHaveBeenCalledTimes(2);
  drawPlain(composer, true, true);
  expect([renderTarget1.samples, renderTarget2.samples]).toEqual([0, 0]);
  drawPlain(composer, false);
  expect([glow.enabled, renderTarget1.samples]).toEqual([true, 4]);
});
