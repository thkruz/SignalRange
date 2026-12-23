import { type Camera, ImageBitmapLoader, type Material, type Object3D, type Scene, Texture, type WebGLRenderer, type WebGLRenderTarget } from 'three';

/** How long the building of the rooms may keep the browser before the game gets a frame, ms */
const SLICE_MS = 6;
/** The same when somebody stands at the door and waits */
const HURRIED_SLICE_MS = 120;

/** Cuts a long job into slices, so that the game goes on while the rooms are built ahead of the first visit */
export class Pace {
  isHurried = false;
  isStopped = false;
  private since_ = performance.now();

  /** Ends the slice when its time is up. Rejects when nobody needs the job any more. */
  async rest(): Promise<void> {
    if (performance.now() - this.since_ >= (this.isHurried ? HURRIED_SLICE_MS : SLICE_MS)) {
      if (!this.isHurried) await new Promise((next) => requestAnimationFrame(next));
      await new Promise((next) => setTimeout(next));
      this.since_ = performance.now();
    }
    if (this.isStopped) throw new Error('the rooms are not needed any more');
  }
}

/** A picture unpacked beside the main thread. An `img` would be unpacked during its upload, with the game standing still. */
export async function loadPicture(url: string, isFlipped = false): Promise<Texture> {
  const loader = new ImageBitmapLoader().setOptions({ imageOrientation: isFlipped ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

  return Object.assign(new Texture(await loader.loadAsync(url)), { flipY: false, needsUpdate: true });
}

const materialsIn = (object: Object3D): Set<Material> => {
  const found = new Set<Material>();
  object.traverse((o) => {
    for (const m of [(o as Partial<{ material: Material | Material[] }>).material ?? []].flat()) found.add(m);
  });

  return found;
};

/**
 * Builds the shaders and uploads the pictures of an object before it is first drawn. The browser builds shaders side by
 * side as long as nobody asks for a result; drawing right away would ask for them one by one.
 */
export async function prepare(renderer: WebGLRenderer, object: Object3D, camera: Camera, scene: Scene, target: WebGLRenderTarget, pace: Pace): Promise<void> {
  const compile = <T>(run: () => T): T => {
    renderer.setRenderTarget(target); // the shaders depend on where they draw to
    const result = run();
    renderer.setRenderTarget(null);

    return result;
  };
  const parts = object.children.length > 0 ? object.children : [object];
  for (const part of [...parts]) {
    compile(() => renderer.compile(part, camera, scene));
    await pace.rest();
  }
  await compile(() => renderer.compileAsync(object, camera, scene));
  const pictures = new Set([...materialsIn(object)].flatMap((m) => Object.values(m).filter((v): v is Texture => v instanceof Texture && !v.isRenderTargetTexture)));
  for (const picture of pictures) {
    if (picture.image) renderer.initTexture(picture);
    await pace.rest();
  }
}
