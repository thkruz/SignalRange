let isOneByOne: boolean | undefined;

/** Firefox builds the shaders of a scene one after another. For a room that can take two minutes on a busy computer. */
export function buildsShadersOneByOne(): boolean {
  if (isOneByOne === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2');
    isOneByOne = !!gl && !gl.getExtension('KHR_parallel_shader_compile');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  return isOneByOne;
}

/** WebKit does build shaders side by side, but on a busy computer the first room still took 80 s. */
const isWebKit = (): boolean => navigator.vendor.startsWith('Apple');

/** How long a 3D scene may load before the game goes on without it */
export const loadLimitMs = (usual: number): number => (buildsShadersOneByOne() || isWebKit() ? usual * 3 : usual);
