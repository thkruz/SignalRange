/**
 * Bakes the light of the rooms of a station on this computer, for its layout file as it is now, and packs it for the game:
 *   npx tsx scripts/site3d-bake.mts gw-01 [--all] [--samples 400] [--keep] [--try]
 * Only rooms with parts that changed since the last bake are done, or every room with --all. It needs the art folder of
 * src/private, Blender 5.3 and an OptiX graphics card. The level editor starts the same command (site3d-bake-server.mjs).
 *
 * The shells keep their light map coordinates: they are the packed models of the game, bent to the layout as the game bends
 * them. So a bake changes the light pictures and their white only. Until all of it succeeded, nothing in the game changes.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync, closeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BufferAttribute, BufferGeometry, Matrix4, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';
import { reshapeShell } from '../src/cctv/indoor/reshape-shell';
import { removeWhiteboard } from '../src/cctv/indoor/shell-without';
import { type LightRecord, lightRecord, staleLight } from '../src/site3d/editor/light';
import { bender } from '../src/site3d/layout/shell-bend';
import type { PartsCatalog, SiteLayout, Vec3 } from '../src/site3d/layout/site-layout';
import type { RoomsFile, SharedFiles } from '../src/cctv/indoor/furnish';
import type { SiteFile } from '../src/site3d/station-file-types';
import { placementOf } from '../src/site3d/cables/placement';
import { roomsToBake, type ShellName } from './site3d-bake-rooms';

const ROOT = resolve(import.meta.dirname, '..');
const ART = join(ROOT, 'src/private/art/equipment');
const WEB = join(ROOT, 'src/private/art/antennas/vortek-9m/web');
const BLENDER = process.env.BLENDER ?? 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe';

interface View {
  readonly picture: string;
  readonly strength: number;
  readonly sun?: boolean;
}
interface Station {
  readonly art: string;
  readonly keepsLampColor: boolean;
  readonly times: readonly { readonly time: 'day' | 'night'; readonly end: string; readonly view: View }[];
}
/** The strengths are those of the art folder: bake_light.py for Vermont, galway/bake.py for Galway */
const STATIONS: Readonly<Record<string, Station>> = {
  'vt-01': { art: ART, keepsLampColor: false, times: [{ time: 'day', end: '', view: { picture: 'ops-view.jpg', strength: 7, sun: true } }] },
  'gw-01': {
    art: join(ART, 'galway'),
    keepsLampColor: true,
    times: [
      { time: 'day', end: '', view: { picture: 'window-day.jpg', strength: 7 } },
      { time: 'night', end: '-night', view: { picture: 'window-night.jpg', strength: 1 } },
    ],
  },
};
const ROOM_ID: Readonly<Record<ShellName, string>> = { room: 'equipment', 'ops-room': 'operations' };

/** A station made in the level editor is baked as the one it was made from: the same times, and the same view outside */
const siteFile = (id: string): string => join(ROOT, `src/site3d/layout/${id}-site.json`);
function ancestor(id: string): string {
  if (Object.hasOwn(STATIONS, id) || !/^[a-z0-9-]+$/u.test(id) || !existsSync(siteFile(id))) return id;

  return ancestor((JSON.parse(readFileSync(siteFile(id), 'utf8')) as SiteFile).from ?? '');
}

const [site = ''] = process.argv.slice(2);
const has = (name: string): boolean => process.argv.includes(`--${name}`);
const samplesAt = process.argv.indexOf('--samples');
const samples = samplesAt > 0 ? Number(process.argv[samplesAt + 1]) : 400;
const station = Object.hasOwn(STATIONS, ancestor(site)) ? STATIONS[ancestor(site)] : undefined;
if (!station || !Number.isInteger(samples) || samples < 1) throw new Error('Name a station that has layout files: npx tsx scripts/site3d-bake.mts gw-01');

const json = <T,>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const say = (step: string): void => console.log(`BAKE ${step}`);
const need = (file: string): string => {
  if (!existsSync(file)) throw new Error(`Missing: ${file} (large art files are on the shared drive)`);

  return file;
};

/** One bake at a time on this computer. A lock whose owner is gone does not count. */
function takeLock(): () => void {
  const file = join(tmpdir(), 'sr-site3d-bake.lock');
  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);

      return true;
    } catch {
      return false;
    }
  };
  if (existsSync(file)) {
    if (isAlive(Number(readFileSync(file, 'utf8')))) throw new Error('Another light bake is running on this computer');
    rmSync(file, { force: true });
  }
  const handle = openSync(file, 'wx');
  writeSync(handle, String(process.pid));
  closeSync(handle);

  return () => rmSync(file, { force: true });
}

async function bake(at: Station): Promise<void> {
  const started = Date.now();
  // The layout as it is now: a save during the bake is for the next one
  const layout = json<SiteLayout>(join(ROOT, `src/site3d/layout/${site}.json`));
  const catalog = json<PartsCatalog>(join(ROOT, 'src/site3d/catalog/parts-catalog.json'));
  const recordFile = join(ROOT, `src/site3d/layout/${site}-light.json`);
  const known = json<LightRecord>(recordFile);
  const stale = staleLight(known, layout, catalog);
  const about = json<SiteFile>(siteFile(site));
  const isCopy = about.from !== undefined;
  // A copy gets a folder of its own with its first bake, and both rooms with it. What it does not have there it still shares.
  const target = isCopy ? `cctv/${site}/indoor/` : about.assets;
  const isFirst = target !== about.assets;
  const rooms = has('all') || isFirst ? (['ops-room', 'room'] as ShellName[]) : roomsToBake(stale, known, layout, catalog);
  if (rooms.length === 0) return say('nothing changed since the last bake');
  const packed = join(ROOT, 'public', target);
  const source = join(ROOT, 'public', isFirst ? about.assets : target);
  const plan = json<RoomsFile>(need(join(source, 'rooms.json')));
  /** The folders to look in, from the station's own to the one that all share with */
  const folders: string[] = [packed];
  for (let shared: SharedFiles | undefined = isFirst ? { from: about.assets.replace(/^cctv\//u, ''), own: [], shared: plan.shared } : plan.shared; shared; shared = shared.shared) {
    folders.push(join(ROOT, 'public/cctv', shared.from));
  }
  const { io } = await import(pathToFileURL(need(join(WEB, 'pack-lib.mjs'))).href);
  const sharp = createRequire(join(WEB, 'package.json'))('sharp');

  const work = join(tmpdir(), `sr-site3d-bake-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'models'), { recursive: true });
  mkdirSync(join(work, 'props'), { recursive: true });
  mkdirSync(join(work, 'surfaces'), { recursive: true });
  try {
    const { place } = placementOf(layout, catalog);
    // Furniture keeps the colors of its own file, all else is dressed as the game does it (bake_light.py): the folder tells which
    const files = new Map<string, string>();
    const folderOf = (model: string): string => {
      const known = files.get(model);
      if (known) return known;
      const places = [`models/${model}.glb`, `props/${model}.glb`].flatMap((f) => folders.map((folder) => [f, join(folder, f)]));
      if (model === 'ops-view') places.push([`models/${model}.glb`, join(at.art, 'models/ops-view.glb')]);
      const found = places.find(([, file]) => existsSync(file));
      if (!found) throw new Error(`The game has no model ${model}`);
      const [path, file] = found;
      files.set(model, path);
      sources.set(path, file);

      return path;
    };
    const sources = new Map<string, string>();
    const parts: { model: string; matrix: number[][] }[] = [];
    const stand = (model: string, spot: (v: Vec3) => Vec3 | undefined, isMirrored = false): void => {
      const from = spot([0, 0, 0]);
      const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map(spot);
      if (!from || !x || !y || !z) throw new Error(`${model} has no place`);
      // As the game stands it (EditorRoom.stand_): a place that is not mirrored yet turns its x axis round
      const axes = new Matrix4().makeBasis(...([x, y, z].map((end) => new Vector3(end[0] - from[0], end[1] - from[1], end[2] - from[2])) as [Vector3, Vector3, Vector3]));
      const side = isMirrored && axes.determinant() > 0 ? -1 : 1;
      parts.push({ model: folderOf(model), matrix: [...[0, 1, 2].map((k) => [side * (x[k] - from[k]), y[k] - from[k], z[k] - from[k], from[k]]), [0, 0, 0, 1]] });
    };
    const by = glassMoved(layout);
    for (const shell of ['room', 'ops-room']) stand(shell, (v) => v);
    stand('ops-view', (v) => [v[0] + by[0], v[1] + by[1], v[2] + by[2]]);
    for (const r of layout.racks) stand((r.width ?? 0) > 0.65 ? 'rack-wide' : 'rack', (v) => place(r.id, v));
    for (const u of layout.racks.flatMap((r) => r.units)) stand(u.model, (v) => place(u.part, v));
    for (const i of layout.items) stand(i.model, (v) => place(i.part, v), Boolean(i.mirrored));

    const find = (file: string): string => need(folders.map((folder) => join(folder, file)).find((f) => existsSync(f)) ?? join(packed, file));
    for (const [path, file] of sources) {
      const shell = (['room', 'ops-room'] as const).find((name) => path === `models/${name}.glb`);
      await unpack(io, file, join(work, path), shell ? bender(layout.shape, ROOM_ID[shell]) : null, shell === 'room');
    }
    const fresh = new Map<string, string>();
    const own = new Set(isFirst ? [] : (plan.shared?.own ?? []));
    const { surfaces } = plan;
    const wall = /^(room|ops-room)-(?:back|front|left|right)$/u;
    for (const name of surfaces.filter((s) => !s.includes('-light'))) {
      const color = isCopy ? about.walls?.[wall.exec(name)?.[1] ?? ''] : undefined;
      const jpg = join(work, `surfaces/${name}.jpg`);
      if (color === undefined) {
        await sharp(find(`surfaces/${name}.webp`)).jpeg({ quality: 95 }).toFile(jpg);
        continue;
      }
      // Always from the picture of the station it was made from, so that a second bake does not color it twice
      const plain = need(folders.slice(1).map((folder) => join(folder, `surfaces/${name}.webp`)).find((f) => existsSync(f)) ?? '');
      const painted = join(work, `${name}.webp`);
      await sharp(await sharp(plain).composite([{ input: { create: { width: 8, height: 8, channels: 3, background: color } }, tile: true, blend: 'multiply' }]).png().toBuffer())
        .webp({ quality: 90, effort: 5 })
        .toFile(painted);
      await sharp(painted).jpeg({ quality: 95 }).toFile(jpg);
      fresh.set(join(packed, `surfaces/${name}.webp`), painted);
      own.add(`surfaces/${name}`);
    }
    for (const { view } of at.times) copyFileSync(need(join(at.art, 'surfaces', view.picture)), join(work, 'surfaces', view.picture));

    // From memory: sharp keeps a file open that it opens itself, and Windows then does not let the new light replace it
    const { width: size } = await sharp(readFileSync(find('surfaces/room-light.webp'))).metadata();
    const jobs = rooms.flatMap((room) => at.times.map(({ time, view }) => ({ room, time, view })));
    writeFileSync(join(work, 'scene.json'), JSON.stringify({ samples, size, keepsLampColor: at.keepsLampColor, jobs, parts }));
    say(`${rooms.join(' and ')}: ${jobs.length} pictures of ${size}, ${samples} samples, ${parts.length} parts`);
    const done = spawnSync(BLENDER, ['--background', '--factory-startup', '--python-exit-code', '3', '--python', join(ART, 'bake_station.py'), '--', work], {
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      timeout: 3_600_000,
      windowsHide: true,
    });
    writeFileSync(join(tmpdir(), 'sr-site3d-bake.log'), `${done.stdout ?? ''}${done.stderr ?? ''}`);
    if (done.status !== 0) throw new Error(`Blender failed (${done.error?.message ?? `exit ${done.status}`}), see ${join(tmpdir(), 'sr-site3d-bake.log')}`);

    const white = json<Record<string, number>>(join(work, 'white.json'));
    for (const { room, time } of jobs) {
      const end = at.times.find((t) => t.time === time)?.end ?? '';
      const made = need(join(work, `surfaces/${room}-${time}-light.jpg`));
      if (!(white[`${room}-${time}`] > 0)) throw new Error(`The light of ${room} is empty`);
      const webp = join(work, `${room}-light${end}.webp`);
      await sharp(made).webp({ quality: 92, effort: 5 }).toFile(webp);
      fresh.set(join(packed, `surfaces/${room}-light${end}.webp`), webp);
      own.add(`surfaces/${room}-light${end}`);
      if (isCopy) continue;
      // The art folder too: the next full pack takes the light from there
      fresh.set(join(at.art, `surfaces/${room}-light${end}.webp`), webp);
      fresh.set(join(at.art, `surfaces/${room}-light${end}.jpg`), made);
    }
    const write = (name: string, file: string, change: (value: Whites) => Whites, space?: number): void => {
      if (!existsSync(file)) return;
      const next = join(work, name);
      writeFileSync(next, JSON.stringify(change(json(file)), null, space) + (space ? '\n' : ''));
      fresh.set(file, next);
    };
    const now = (time: string): Record<string, number> => Object.fromEntries(jobs.filter((j) => j.time === time).map((j) => [j.room, white[`${j.room}-${time}`]]));
    write('rooms.json', join(source, 'rooms.json'), (r) => ({
      ...r,
      ...(isCopy ? { shared: { ...(isFirst ? { from: about.assets.replace(/^cctv\//u, ''), shared: plan.shared } : plan.shared), own: [...own].sort() } } : {}),
      white: { ...r.white, ...now('day') },
      ...(r.baked ? { baked: { ...r.baked, night: { ...r.baked.night, white: { ...r.baked.night.white, ...now('night') } } } } : {}),
    }));
    if (isFirst) {
      fresh.set(join(packed, 'rooms.json'), join(work, 'rooms.json'));
      fresh.delete(join(source, 'rooms.json'));
      if (plan.hasBounce) fresh.set(join(packed, 'bounce.bin'), need(join(source, 'bounce.bin')));
      const moved = join(work, 'site.json');
      writeFileSync(moved, `${JSON.stringify({ ...about, assets: target }, null, 2)}\n`);
      fresh.set(siteFile(site), moved);
    }
    const inShell = (s: Whites): Whites => ({ ...s, white: { day: { ...s.white.day, ...now('day') }, night: { ...s.white.night, ...now('night') } } });
    if (isCopy) say(`its own files are in public/${target}`);
    else if (at.times.length > 1) {
      write('packed-shell.json', join(packed, 'shell.json'), inShell);
      write('art-shell.json', join(at.art, 'shell.json'), inShell, 2);
    } else write('art-light.json', join(at.art, 'surfaces/light.json'), (w) => ({ ...w, ...now('day') }));
    const record = join(work, 'record.json');
    writeFileSync(record, `${JSON.stringify(lightRecord(layout, catalog), null, 2)}\n`);
    fresh.set(recordFile, record);
    if (has('try')) say(`only a try, see ${work}`);
    else replaceAll(fresh, join(work, 'old'));
    say(`done in ${Math.round((Date.now() - started) / 1000)} s, white ${JSON.stringify(white)}`);
  } finally {
    if (!has('keep') && !has('try')) rmSync(work, { recursive: true, force: true });
  }
}

type Whites = Record<string, any>;

/** All or nothing: if one file cannot be written, the old ones come back */
function replaceAll(fresh: ReadonlyMap<string, string>, keep: string): void {
  mkdirSync(keep, { recursive: true });
  for (const file of fresh.keys()) mkdirSync(dirname(file), { recursive: true });
  const old: [file: string, copy: string | undefined][] = [];
  try {
    for (const [n, [file, from]] of [...fresh].entries()) {
      const copy = existsSync(file) ? join(keep, String(n)) : undefined;
      if (copy) copyFileSync(file, copy);
      copyFileSync(from, `${file}.tmp`);
      old.push([file, copy]);
      renameSync(`${file}.tmp`, file);
    }
  } catch (error) {
    for (const [file, copy] of old) {
      if (copy) copyFileSync(copy, file);
      else rmSync(file, { force: true });
    }
    for (const file of fresh.keys()) rmSync(`${file}.tmp`, { force: true });
    throw error;
  }
}

/** The view stands behind the window and goes with it */
function glassMoved({ shape }: SiteLayout): Vec3 {
  if (!shape) return [0, 0, 0];
  const [now, was] = [shape.window, shape.modeled.window];
  const middle = (a: number, b: number): number => (a + b) / 2;

  return [middle(now.left, now.right) - middle(was.left, was.right), middle(now.sill, now.head) - middle(was.sill, was.head), now.glassZ - was.glassZ];
}

/** Writes a packed model with plain numbers, which Blender reads, bent to the walls of the layout */
async function unpack(io: any, file: string, to: string, bend: ReturnType<typeof bender>, isEquipmentRoom: boolean): Promise<void> {
  const doc = await io.read(file);
  const root = doc.getRoot();
  const seen = new Set();
  for (const mesh of root.listMeshes()) {
    const { posScale, posOffset } = mesh.getExtras() as { posScale?: number; posOffset?: Vec3 };
    for (const p of mesh.listPrimitives()) {
      for (const name of p.listSemantics()) {
        const a = p.getAttribute(name);
        if (seen.has(a)) continue;
        seen.add(a);
        if (name === 'POSITION' && posScale !== undefined && posOffset) {
          a.setArray(Float32Array.from(a.getArray() as ArrayLike<number>, (v, i) => v * posScale + posOffset[i % 3])).setNormalized(false);
        } else if (!(a.getArray() instanceof Float32Array)) {
          const flat: number[] = [];
          for (let i = 0; i < a.getCount(); i++) flat.push(...a.getElement(i, []));
          a.setArray(new Float32Array(flat)).setNormalized(false);
        }
      }
    }
  }
  // What the game leaves out of the shell casts no shadow either
  if (isEquipmentRoom) {
    let removed = 0;
    for (const node of root.listNodes()) {
      for (const p of node.getMesh()?.listPrimitives() ?? []) {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(p.getAttribute('POSITION').getArray(), 3));
        const index = p.getIndices();
        geometry.setIndex(new BufferAttribute(Uint32Array.from(index.getArray()), 1));
        const mesh = new Mesh(geometry, new MeshBasicMaterial({ name: p.getMaterial().getName() }));
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(node.getWorldMatrix());
        const cut = removeWhiteboard(mesh);
        if (cut > 0) index.setArray(Uint32Array.from(mesh.geometry.index?.array ?? []));
        removed += cut;
      }
    }
    say(`whiteboard: ${removed} triangles left out`);
  }
  if (bend) {
    const shell = new Object3D();
    const pairs: [Mesh, { setArray(v: Float32Array): void }][] = [];
    for (const node of root.listNodes()) {
      for (const p of node.getMesh()?.listPrimitives() ?? []) {
        const geometry = new BufferGeometry();
        const position = p.getAttribute('POSITION');
        geometry.setAttribute('position', new BufferAttribute(position.getArray(), 3));
        const index = p.getIndices();
        if (index) geometry.setIndex(new BufferAttribute(index.getArray(), 1));
        const mesh = new Mesh(geometry);
        mesh.matrixAutoUpdate = false;
        mesh.matrix = new Matrix4().fromArray(node.getWorldMatrix());
        shell.add(mesh);
        pairs.push([mesh, position]);
      }
    }
    reshapeShell(shell, bend);
    for (const [mesh, position] of pairs) position.setArray(Float32Array.from(mesh.geometry.getAttribute('position').array));
  }
  for (const extension of root.listExtensionsUsed()) if (/meshopt|quantization/u.test(extension.extensionName)) extension.dispose();
  await io.write(to, doc);
}

const free = takeLock();
try {
  await bake(station);
} catch (error) {
  console.log(`BAKE ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  free();
}
