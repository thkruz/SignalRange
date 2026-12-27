/**
 * The level editor's Save, on the dev server (rspack.config.mts `devServer`) and on a trial server started with
 * `serve-dist.mjs --save-layouts`; no build has it. POST takes a layout from this machine and writes it as
 * src/site3d/layout/<site>.json, and nothing else: the name must be the station's own, the file must already exist and
 * the layout must parse. A scene that is no station has its file elsewhere: site3d-scene-files.mjs. GET answers that file, because a built copy still holds the layout it was built from.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { sceneFile } from './site3d-scene-files.mjs';

export const SAVE_PATH = '/__site3d/layout/';
const LIMIT = 2_000_000;
/** The repository this script is part of: where the validator and the catalog come from */
const CODE = fileURLToPath(new URL('..', import.meta.url));
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u;

/** A page of another site, or another machine, asks in vain */
export function isLocal(request) {
  const { host, origin } = request.headers;
  if (!LOCAL.has(request.socket.remoteAddress) || !LOCAL_HOST.test(host ?? '')) return false;

  return origin === undefined || origin === `http://${host}` || origin === `https://${host}`;
}

const load = async () => {
  const at = (path) => tsImport(join(CODE, path).replaceAll('\\', '/').replace(/^(?=[A-Z]:)/iu, 'file:///'), import.meta.url);
  const [{ parseLayout }, { layoutText }] = await Promise.all([at('src/site3d/layout/validate.ts'), at('src/site3d/layout/layout-text.ts')]);
  const parts = (path) => JSON.parse(readFileSync(join(CODE, path), 'utf8'));
  const catalog = parts('src/site3d/catalog/parts-catalog.json');

  return (value, site) => {
    const read = parseLayout(value, Object.assign({}, catalog, ...(sceneFile(site)?.parts ?? []).map(parts)));

    return read.ok ? { station: read.layout.station, text: layoutText(read.layout) } : null;
  };
};

/** The validator, loaded once, when it is first asked for */
export function layoutReader() {
  let reading;

  return () => {
    reading ??= load().catch((error) => {
      reading = undefined;
      throw error;
    });

    return reading;
  };
}

/** All or nothing: a write that fails half way leaves the old file */
function replaceFile(file, text) {
  const part = `${file}.tmp`;
  try {
    writeFileSync(part, text);
    renameSync(part, file);
  } catch (error) {
    try {
      rmSync(part, { force: true });
    } catch {
      // The first error is the one to report
    }
    throw error;
  }
}

/**
 * @param root The repository whose layout files are read and written. `folder` and `reader` are for the test.
 * @returns a `(request, response, next)` handler
 */
export function layoutSave({ root, folder = join(root, 'src/site3d/layout'), reader }) {
  let read = reader;
  let loading;
  let failure;
  /** Loads the validator once. After a failure the next request tries again. */
  const ready = () => {
    loading ??= load().then(
      (made) => {
        read = made;
      },
      (error) => {
        loading = undefined;
        failure = error;
      }
    );

    return loading;
  };

  return (request, response, next) => {
    const url = request.url ?? '';
    if (!url.startsWith(SAVE_PATH)) return next();
    const answer = (status, body) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(body));
    };
    if (!isLocal(request)) return answer(403, { error: 'only from this machine' });
    if (request.method !== 'GET' && request.method !== 'POST') return answer(405, { error: 'GET or POST only' });
    if (request.method === 'POST' && !String(request.headers['content-type']).startsWith('application/json')) return answer(415, { error: 'JSON only' });
    const site = url.slice(SAVE_PATH.length);
    if (!/^[a-z0-9-]+$/u.test(site)) return answer(400, { error: 'not a site name' });
    const scene = sceneFile(site);
    const path = scene?.layout ?? `src/site3d/layout/${site}.json`;
    const file = scene ? join(root, path) : join(folder, `${site}.json`);
    if (!existsSync(file)) return answer(404, { error: 'no layout of that name' });
    if (request.method === 'GET') {
      // The validator takes seconds to load: begin when the editor opens, not when somebody waits for the first save
      if (!read) ready();
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');

      return response.end(readFileSync(file));
    }
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= LIMIT) chunks.push(chunk);
    });
    request.on('end', async () => {
      if (size > LIMIT) return answer(413, { error: 'too large' });
      let layout;
      try {
        if (!read) await ready();
        if (!read) throw failure;
        layout = read(JSON.parse(Buffer.concat(chunks).toString('utf8')), site);
      } catch (error) {
        return answer(422, { error: String(error.message ?? error) });
      }
      if (layout?.station.toLowerCase() !== site) return answer(422, { error: `not a layout of ${site}` });
      try {
        replaceFile(file, layout.text);
      } catch (error) {
        return answer(500, { error: `the file could not be written (${error.code ?? error.message})` });
      }

      return answer(200, { file: path });
    });
  };
}
