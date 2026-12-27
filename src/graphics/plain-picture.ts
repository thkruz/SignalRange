import type { DirectionalLight, LightShadow, Object3D, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { GraphicsSettings } from './graphics-settings';

/** Edges as fine as asked for. A buffer is made anew at the next drawing. */
export function smoothEdges(target: WebGLRenderTarget, samples: number): void {
  if (target.samples === samples) return;
  target.samples = samples;
  target.dispose();
}

/** Glow around bright things and smooth edges, as far as they are wanted */
export function drawWith({ passes, renderTarget1, renderTarget2 }: EffectComposer, { glow, edges }: Pick<GraphicsSettings, 'glow' | 'edges'>): void {
  for (const pass of passes) if (pass instanceof UnrealBloomPass) pass.enabled = glow;
  smoothEdges(renderTarget1, edges);
  smoothEdges(renderTarget2, edges);
}

/** Four times as many pixels need a gigabyte */
const LARGEST_SHADOWS = 8192;
const normalShadows = new WeakMap<LightShadow, { size: number; bias: number; normalBias: number }>();

/** Shadow pictures of all lights, compared to the size each was made with. True when they have to be drawn again. */
export function sizeShadows(renderer: WebGLRenderer, scene: Object3D, factor: number): boolean {
  let isNew = false;
  const largest = Math.min(LARGEST_SHADOWS, renderer.capabilities.maxTextureSize);
  scene.traverse((o) => {
    const shadow = (o as Partial<DirectionalLight>).shadow as LightShadow | undefined;
    if (!shadow) return;
    const normal = normalShadows.get(shadow) ?? { size: shadow.mapSize.x, bias: shadow.bias, normalBias: shadow.normalBias };
    normalShadows.set(shadow, normal);
    const size = Math.min(largest, normal.size * factor);
    if (size === shadow.mapSize.x) return;
    shadow.mapSize.setScalar(size);
    // Larger pixels reach further along a surface, which would then shade itself in stripes
    const coarser = Math.max(1, normal.size / size);
    shadow.bias = normal.bias * coarser;
    shadow.normalBias = normal.normalBias * coarser;
    shadow.map?.dispose();
    shadow.map = null;
    shadow.needsUpdate = true;
    isNew = true;
  });
  if (isNew) renderer.shadowMap.needsUpdate = true;

  return isNew;
}

/** Draws while some things are hidden. Shadows that are due wait for the next pass, or they would lack what is hidden. */
export function drawWithout(renderer: Pick<WebGLRenderer, 'shadowMap'>, hidden: readonly Object3D[], draw: () => void): void {
  const shown = hidden.filter((o) => o.visible);
  const isShadowDue = renderer.shadowMap.needsUpdate;
  renderer.shadowMap.needsUpdate = false;
  for (const o of shown) o.visible = false;
  draw();
  for (const o of shown) o.visible = true;
  renderer.shadowMap.needsUpdate = isShadowDue;
}
