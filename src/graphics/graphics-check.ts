/** What draws the 3D rooms in this browser: a graphics device, the processor (slow), or nothing */
export type Graphics = 'hardware' | 'software' | 'none';

/** `sr-graphics=software`: the player goes on without a graphics device. playwright.config.ts sets it for all specs. */
export const GRAPHICS_COOKIE = 'sr-graphics';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/iu;

/** Safari without a working graphics driver gives a picture that is lost from the start: it draws nothing and answers null to everything */
export const isUsable = (gl: WebGL2RenderingContext | null): gl is WebGL2RenderingContext => !!gl && !gl.isContextLost();

/** Every probe takes one of the few 3D pictures a page may have, so give it back at once */
function probe(attributes?: WebGLContextAttributes): { renderer: string } | null {
  const gl = document.createElement('canvas').getContext('webgl2', attributes);
  if (!isUsable(gl)) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();

  return { renderer };
}

export function checkGraphics(): Graphics {
  const fast = probe({ failIfMajorPerformanceCaveat: true });
  if (fast) return SOFTWARE.test(fast.renderer) ? 'software' : 'hardware';

  return probe() ? 'software' : 'none';
}

/** Graphics that are part of the processor share its memory and power. Browsers may hide the name: see `isNameHidden`. */
export const isBuiltIn = (renderer: string): boolean =>
  /mali|adreno|powervr|videocore/iu.test(renderer) ||
  (/intel/iu.test(renderer) && !/arc(?:\(tm\))?\s+(?:pro\s+)?[ab]\d/iu.test(renderer)) ||
  /radeon(?:\(tm\))?\s+(?:graphics|vega\s+\d+|\d{3}m\b)/iu.test(renderer);

/** Brave gives only its own name, for one */
export const isNameHidden = (renderer: string): boolean => !/nvidia|geforce|quadro|\bamd\b|\bati\b|radeon|intel|apple|mali|adreno|powervr|videocore/iu.test(renderer);

let builtIn: boolean | undefined;

/** Whether this browser draws with built-in graphics, or does not tell: a fast card loses only seconds by a light start. Asked once. */
export function hasBuiltInGraphics(): boolean {
  if (builtIn === undefined) {
    const drawn = probe();
    builtIn = !!drawn && (isBuiltIn(drawn.renderer) || isNameHidden(drawn.renderer));
  }

  return builtIn;
}

export function acceptSlowGraphics(): void {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store is missing in Firefox
  document.cookie = `${GRAPHICS_COOKIE}=software; path=/; max-age=31536000; SameSite=Lax`;
}

export function acceptsSlowGraphics(): boolean {
  return document.cookie.split(/;\s*/u).includes(`${GRAPHICS_COOKIE}=software`);
}
