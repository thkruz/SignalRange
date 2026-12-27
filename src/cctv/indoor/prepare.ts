import { buildsShadersOneByOne } from '@app/graphics/load-limit';
import {
  type Camera,
  Group,
  ImageBitmapLoader,
  type Material,
  Mesh,
  type Object3D,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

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

/** Longest wait for the graphics device, ms. It is only a courtesy to the game: drawing works without it. */
const DEVICE_LIMIT_MS = 4000;

/**
 * Until the graphics device has done all that it was given. The next question to it (a shader that is new, a large
 * picture) would wait for that as well, with the whole page standing still. Call it only after giving the device some
 * work: Chromium takes a quarter of a second to report the end of nothing at all.
 */
export async function deviceIsFree(renderer: WebGLRenderer): Promise<void> {
  // Firefox never told the end while the shaders of the rooms were waiting: each question took the whole limit
  if (buildsShadersOneByOne()) return;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!mark) return;
  gl.flush();
  const until = performance.now() + DEVICE_LIMIT_MS;
  while (gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED && !gl.isContextLost() && performance.now() < until) await new Promise((next) => setTimeout(next, 4));
  gl.deleteSync(mark);
}

/** A picture unpacked beside the main thread. An `img` would be unpacked during its upload, with the game standing still. */
export async function loadPicture(url: string, isFlipped = false): Promise<Texture> {
  const loader = new ImageBitmapLoader().setOptions({ imageOrientation: isFlipped ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

  return Object.assign(new Texture(await loader.loadAsync(url)), { flipY: false, needsUpdate: true });
}

const isSent = (renderer: WebGLRenderer, picture: Texture): boolean =>
  renderer.properties.has(picture) && (renderer.properties.get(picture) as { __version?: number }).__version === picture.version;

/** Pictures that are sent before the device gets time to take them in */
const PICTURES_AT_ONCE = 8;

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
  const uniformsOf = (m: Material): unknown[] => (m instanceof ShaderMaterial ? Object.values(m.uniforms).map((u) => u.value) : []);
  const pictures = new Set(
    [...materialsIn(object)].flatMap((m) => [...Object.values(m), ...uniformsOf(m)].filter((v): v is Texture => v instanceof Texture && !v.isRenderTargetTexture))
  );
  let sent = 0;
  for (const picture of pictures) {
    if (!picture.image || isSent(renderer, picture)) continue;
    renderer.initTexture(picture);
    if (++sent % PICTURES_AT_ONCE === 0) await deviceIsFree(renderer);
    await pace.rest();
  }
}

/** Pictures between two programs that nobody waits for */
const PICTURES_BETWEEN = 20;

/**
 * Builds the programs of the hidden things below `scene` while the game runs, one at a time. Firefox builds a program with
 * the page standing still: four in one picture took 133 ms.
 */
export class LateBuild {
  private readonly things_: Object3D[] = [];
  private wait_ = 0;

  constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly scene_: Scene
  ) {
    const seen = new Set<Object3D>();
    scene_.traverseVisible((o) => seen.add(o));
    scene_.traverse((o) => {
      if (!seen.has(o) && 'material' in o) this.things_.push(o);
    });
  }

  /** Call it once for every picture. False when all is built. */
  next(camera: Camera, target: WebGLRenderTarget): boolean {
    if (this.wait_-- > 0) return true;
    const count = (): number => this.renderer_.info.programs?.length ?? 0;
    const before = count();
    this.renderer_.setRenderTarget(target); // the shaders depend on where they draw to
    while (this.things_.length > 0 && count() === before) {
      const thing = this.things_.shift() as Object3D;
      const alone = { traverseVisible: () => undefined, traverse: (visit: (o: Object3D) => void) => visit(thing) } as unknown as Object3D;
      this.renderer_.compile(alone, camera, this.scene_);
    }
    this.renderer_.setRenderTarget(null);
    this.wait_ = PICTURES_BETWEEN;

    return this.things_.length > 0;
  }
}

/** Materials of a pass that its settings never let it draw with */
function unusedIn(pass: object): Set<unknown> {
  if (!(pass instanceof GTAOPass)) return new Set();

  return new Set([pass.depthRenderMaterial, ...(pass.output === GTAOPass.OUTPUT.Off ? [pass.copyMaterial, pass.blendMaterial] : [])]);
}

/** Builds the shaders of the steps that work on the finished picture, side by side. Drawing would ask for them one by one. */
export async function preparePasses(renderer: WebGLRenderer, passes: readonly object[], camera: Camera, target: WebGLRenderTarget | null): Promise<void> {
  const area = new PlaneGeometry(2, 2);
  area.deleteAttribute('normal'); // as three draws these steps; with normals it would be another shader
  const quads = new Group();
  for (const pass of passes) {
    const unused = unusedIn(pass);
    for (const m of Object.values(pass).flat()) if (m instanceof ShaderMaterial && !unused.has(m)) quads.add(new Mesh(area, m));
  }
  renderer.setRenderTarget(target);
  const isReady = renderer.compileAsync(quads, camera, new Scene());
  renderer.setRenderTarget(null);
  await isReady;
  area.dispose();
}
