import { DataTexture, type Material, type Object3D, UniformsLib, type WebGLRenderer } from 'three';

/**
 * The tables that three.js keeps for all renderers of the page: one for reflections, two for each kind of area light.
 * Each remembers every renderer that drew with it, and through it the canvas and the page around that. Ask before the
 * materials are freed. Freeing a table frees every copy of it; a renderer that is still in use makes its copy again.
 */
export function sharedTextures(renderer: WebGLRenderer, scenes: readonly Object3D[]): Set<DataTexture> {
  const { LTC_FLOAT_1, LTC_FLOAT_2, LTC_HALF_1, LTC_HALF_2 } = UniformsLib as Record<string, unknown>;
  const found = new Set([LTC_FLOAT_1, LTC_FLOAT_2, LTC_HALF_1, LTC_HALF_2].filter((t): t is DataTexture => t instanceof DataTexture));
  for (const scene of scenes) {
    scene.traverse((o) => {
      for (const m of [(o as Partial<{ material: Material | Material[] }>).material ?? []].flat()) {
        const { uniforms } = renderer.properties.get(m) as { uniforms?: Record<string, { value?: unknown } | undefined> };
        const table = uniforms?.dfgLUT?.value;
        if (table instanceof DataTexture) found.add(table);
      }
    });
  }

  return found;
}
