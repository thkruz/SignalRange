/**
 * The level editor's "New station from this one", on the dev server and on a trial server with `--save-layouts`; no build
 * has it. POST /__site3d/station/<source> with `{ id, name }` copies the layout, cable and light files of a present
 * station under the new id and writes `<id>-site.json`, which makes them a station. The folder is fixed, the source is
 * one of the present stations, and the file names come from an id that fits a pattern. A present file is never touched.
 * GET /__site3d/station/<id> answers the files of a station, because a built copy knows only those it was built with.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLocal, layoutReader } from './site3d-layout-save.mjs';

export const STATION_PATH = '/__site3d/station/';
const ID = /^[A-Z]{2}-\d{2}$/u;
const NAME = /^\p{L}[\p{L}\p{N} .'-]{0,39}$/u;
const KINDS = ['', '-cables', '-light', '-site'];

/** The stations of a layout folder, as the game finds them */
export const stationsIn = (folder) =>
  readdirSync(folder)
    .flatMap((file) => /^([a-z0-9-]+)-site\.json$/u.exec(file)?.[1] ?? [])
    .sort();

/** Why this id and name cannot be a new station, or nothing */
export function whyNot({ id, name } = {}, present = []) {
  if (typeof id !== 'string' || !ID.test(id)) return 'the id has to be two capital letters, a dash and two digits, such as SH-02';
  if (typeof name !== 'string' || !NAME.test(name) || name !== name.trim()) return "the name has to begin with a letter and have up to 40 letters, digits, spaces, dots, dashes or '";
  if (present.includes(id.toLowerCase())) return `there is a station ${id} already`;

  return undefined;
}

/** @param reader Checks a layout and answers its text, as in site3d-layout-save.mjs. `folder` and `reader` are for the test. */
export function stationNew({ root, folder = join(root, 'src/site3d/layout'), reader = layoutReader() }) {
  const json = (name) => JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
  const textOf = (value) => `${JSON.stringify(value, null, 2)}\n`;

  const make = async (source, { id, name }) => {
    const key = id.toLowerCase();
    const old = json(source);
    const layout = (await reader())({
      ...old,
      station: id,
      like: old.like ?? old.station,
      racks: old.racks.map((rack) => ({ ...rack, label: rack.label.replaceAll(old.station, id) })),
    });
    if (!layout) throw new Error(`the layout of ${source} is not valid`);
    const { walls: _, ...site } = json(`${source}-site`);
    // The site file is last: without it, the others are no station
    const files = [
      [key, layout.text],
      [`${key}-cables`, readFileSync(join(folder, `${source}-cables.json`), 'utf8')],
      [`${key}-light`, readFileSync(join(folder, `${source}-light.json`), 'utf8')],
      [`${key}-site`, textOf({ ...site, name, from: source })],
    ].map(([file, text]) => [join(folder, `${file}.json`), text]);
    const taken = files.find(([file]) => existsSync(file));
    if (taken) throw new Error(`there is a file of ${id} already`);
    const written = [];
    try {
      for (const [file, text] of files) {
        writeFileSync(file, text, { flag: 'wx' });
        written.push(file);
      }
    } catch (error) {
      for (const file of written) rmSync(file, { force: true });
      throw new Error(`the files could not be written (${error.code ?? error.message})`);
    }

    return { site: key, files: KINDS.map((kind) => `src/site3d/layout/${key}${kind}.json`) };
  };

  return (request, response, next) => {
    const url = request.url ?? '';
    if (!url.startsWith(STATION_PATH)) return next();
    const answer = (status, body) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(body));
    };
    if (!isLocal(request)) return answer(403, { error: 'only from this machine' });
    const source = stationsIn(folder).find((station) => station === url.slice(STATION_PATH.length));
    if (!source) return answer(404, { error: 'no station of that name' });
    if (request.method === 'GET') {
      try {
        return answer(200, { site: json(`${source}-site`), layout: json(source), cables: json(`${source}-cables`), light: json(`${source}-light`) });
      } catch {
        return answer(500, { error: `the files of ${source} cannot be read` });
      }
    }
    if (request.method !== 'POST') return answer(405, { error: 'GET or POST only' });
    if (!String(request.headers['content-type']).startsWith('application/json')) return answer(415, { error: 'JSON only' });
    let text = '';
    request.on('data', (chunk) => {
      if (text.length <= 1000) text += chunk;
    });
    request.on('end', async () => {
      let wanted;
      try {
        if (text.length > 1000) throw new Error('too long');
        wanted = JSON.parse(text) ?? undefined;
      } catch {
        return answer(400, { error: 'not a request for a station' });
      }
      const why = whyNot(wanted, stationsIn(folder));
      if (why) return answer(422, { error: why });
      try {
        return answer(201, await make(source, wanted));
      } catch (error) {
        return answer(500, { error: String(error.message ?? error) });
      }
    });
  };
}
