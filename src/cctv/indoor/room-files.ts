import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { spotsWith } from '@app/site3d/layout/spots';
import type { StationSite } from '@app/site3d/sites';
import type { RoomsFile } from './furnish';
import { type BakedLight, type BakedUniforms, printMaterial, type RoomUniforms } from './materials';
import { loadPicture } from './prepare';
import { useRoomsOf, useSpots } from './room-plan';

const folderOf = (base: string, from: string): string => base.replace(/[^/]+\/indoor\/$/u, from);

/** A station can also place what only the stations it shares with have a drawing of. Without their plan it keeps its own list. */
export async function withSharedParts(base: string, plan: RoomsFile): Promise<RoomsFile> {
  const [models, prints] = [new Set(plan.models), new Set(plan.prints)];
  for (let { shared } = plan; shared; { shared } = shared) {
    const file = `${folderOf(base, shared.from)}rooms.json`;
    const other = await fetch(file)
      .then((r) => (r.ok ? (r.json() as Promise<RoomsFile>) : undefined))
      .catch(() => undefined);
    for (const id of other?.models ?? []) models.add(id);
    for (const id of other?.prints ?? []) prints.add(id);
  }

  return { ...plan, models: [...models], prints: [...prints] };
}

/** The plan of one station's rooms, its layout, and where each of its files is */
export class RoomFiles {
  constructor(
    readonly base: string,
    readonly plan: RoomsFile,
    readonly layout: SiteLayout,
    readonly catalog: PartsCatalog
  ) {}

  /** Reads rooms.json and the layout, and makes the rooms of this station the ones shown */
  static async open(base: string, of: string | StationSite = base): Promise<RoomFiles> {
    const site = useRoomsOf(of);
    const [response, layout, catalog] = await Promise.all([
      fetch(`${base}rooms.json`),
      site.layout(),
      import('@app/site3d/catalog/parts-catalog.json').then((file) => file.default as unknown as PartsCatalog),
    ]);
    // A server that falls back to its front page answers a missing file with 200 and HTML
    if (!response.ok || !/json/u.test(response.headers.get('content-type') ?? '')) {
      throw new Error(`the rooms of ${site.station} (${site.name}) are missing: ${base}rooms.json (${response.status})`);
    }
    const own = await (response.json() as Promise<RoomsFile>).catch(() => {
      throw new Error(`the room plan of ${site.station} (${site.name}) cannot be read: ${base}rooms.json`);
    });
    const plan = await withSharedParts(base, own);

    useSpots(site, spotsWith(layout, catalog, site.rooms.spots, site.rooms.written));

    return new RoomFiles(base, plan, layout, catalog);
  }

  /** `path` is as in `models/rack.glb`. What the station does not have itself comes from the station it shares with, and so on. */
  readonly url = (path: string): string => {
    const name = path.replace(/\.\w+$/u, '');
    let [folder, { shared }] = [this.base, this.plan];
    while (shared && !shared.own.includes(name)) {
      folder = folderOf(this.base, shared.from);
      shared = shared.shared;
    }

    return `${folder}${path}`;
  };

  /** Tells the shaders which view was outside the window when the light was baked */
  useBake(uniforms: BakedUniforms): void {
    const { baked } = this.plan;
    if (!baked) return;
    uniforms.bakedDay.value.set(...baked.day.view);
    uniforms.bakedNight.value.set(...baked.night.view);
  }

  /** The light pictures of a model; null when it has none */
  async light(id: string): Promise<BakedLight | null> {
    const { surfaces, white, baked } = this.plan;
    if (!surfaces.includes(`${id}-light`)) return null;
    const load = async (name: string): Promise<BakedLight['day']> => Object.assign(await loadPicture(this.url(`surfaces/${name}.webp`)), { channel: 1, anisotropy: 4 });
    const night = baked && surfaces.includes(`${id}-light-night`) ? { map: await load(`${id}-light-night`), white: baked.night.white[id] } : undefined;

    return { day: await load(`${id}-light`), white: white[id], night, hasSunPatch: !baked };
  }

  /** The light that the rooms throw back, measured by IndoorScene.measureLight; null when nobody has yet */
  async bounce(): Promise<Uint16Array | null> {
    if (!this.plan.hasBounce) return null;
    const response = await fetch(`${this.base}bounce.bin`);
    if (!response.ok) throw new Error(`the measured light is missing: ${this.base}bounce.bin (${response.status})`);

    return new Uint16Array(await response.arrayBuffer());
  }

  async print(id: string, uniforms: RoomUniforms): Promise<ReturnType<typeof printMaterial> | null> {
    return this.plan.prints.includes(id) ? printMaterial(await loadPicture(this.url(`prints/${id}.webp`)), uniforms) : null;
  }
}
