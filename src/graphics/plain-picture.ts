import type { WebGLRenderTarget } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** What of the looks a computer can afford */
export interface Effects {
  readonly hasContactShading: boolean;
  /** No glow and coarser edges */
  readonly isPlain: boolean;
  /** Also no smooth edges, and no extras that a place may have. For the levels with fewer pixels. */
  readonly isBare?: boolean;
}

/** Edges as fine as they get, or coarser ones that cost less. A buffer is made anew at the next drawing. */
export function smoothEdges(target: WebGLRenderTarget, isPlain: boolean, isBare = false): void {
  const samples = isBare ? 0 : isPlain ? 2 : 4;
  if (target.samples === samples) return;
  target.samples = samples;
  target.dispose();
}

/** Draw without the glow around bright things and with coarser edges, or with both again */
export function drawPlain({ passes, renderTarget1, renderTarget2 }: EffectComposer, isPlain: boolean, isBare = false): void {
  for (const pass of passes) if (pass instanceof UnrealBloomPass) pass.enabled = !isPlain;
  smoothEdges(renderTarget1, isPlain, isBare);
  smoothEdges(renderTarget2, isPlain, isBare);
}
