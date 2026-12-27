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

/** How long a 3D scene may stand still while it loads before the game goes on without it */
export const loadLimitMs = (usual: number): number => (buildsShadersOneByOne() || isWebKit() ? usual * 3 : usual);

const TICK_MS = 1000;

export interface LoadWatch {
  /** The scene got further: it is now busy with `phase` */
  step(phase: string): void;
  stop(): void;
}

/**
 * Watches a scene that loads, and gives up when it gets no further for `loadLimitMs(usual)`. It counts ticks and not the
 * time of day: building shaders can hold the page for half a minute, and a page that works is not a page that stands still.
 */
export function watchLoad(usual: number, giveUp: (phase: string) => void): LoadWatch {
  const patience = loadLimitMs(usual);
  let phase = 'start';
  let quiet = 0;
  const timer = setInterval(() => {
    quiet += TICK_MS;
    if (quiet < patience) return;
    clearInterval(timer);
    void import('./drop-downloads').then(({ dropDownloads }) => dropDownloads());
    giveUp(phase);
  }, TICK_MS);

  return {
    step: (next) => {
      phase = next;
      quiet = 0;
    },
    stop: () => clearInterval(timer),
  };
}
