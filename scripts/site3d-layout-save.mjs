/**
 * The level editor's Save, on the dev server only (rspack.config.mts `devServer`; no build has it).
 * Takes a layout from this machine and writes it as src/site3d/layout/<site>.json, and nothing else:
 * the name must be the station's own, the file must already exist and the layout must parse.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';

export const SAVE_PATH = '/__site3d/layout/';
const LIMIT = 2_000_000;
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u;

/** A page of another site, or another machine, asks in vain */
function isLocal(request) {
  const { host, origin } = request.headers;
  if (!LOCAL.has(request.socket.remoteAddress) || !LOCAL_HOST.test(host ?? '')) return false;

  return origin === undefined || origin === `http://${host}` || origin === `https://${host}`;
}

const load = async (root) => {
  const at = (path) => tsImport(join(root, path).replaceAll('\\', '/').replace(/^(?=[A-Z]:)/iu, 'file:///'), import.meta.url);
  const [{ parseLayout }, { layoutText }] = await Promise.all([at('src/site3d/layout/validate.ts'), at('src/site3d/layout/layout-text.ts')]);
  const catalog = JSON.parse(readFileSync(join(root, 'src/site3d/catalog/parts-catalog.json'), 'utf8'));

  return (value) => {
    const read = parseLayout(value, catalog);

    return read.ok ? { station: read.layout.station, text: layoutText(read.layout) } : null;
  };
};

/**
 * @param root The repository. `folder` and `reader` are for the test.
 * @returns a `(request, response, next)` handler
 */
export function layoutSave({ root, folder = join(root, 'src/site3d/layout'), reader }) {
  let read = reader;

  return (request, response, next) => {
    const url = request.url ?? '';
    if (!url.startsWith(SAVE_PATH)) return next();
    const answer = (status, body) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(body));
    };
    if (!isLocal(request)) return answer(403, { error: 'only from this machine' });
    if (request.method !== 'POST') return answer(405, { error: 'POST only' });
    if (!String(request.headers['content-type']).startsWith('application/json')) return answer(415, { error: 'JSON only' });
    const site = url.slice(SAVE_PATH.length);
    if (!/^[a-z0-9-]+$/u.test(site)) return answer(400, { error: 'not a site name' });
    const file = join(folder, `${site}.json`);
    if (!existsSync(file)) return answer(404, { error: 'no layout of that name' });
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size <= LIMIT) chunks.push(chunk);
    });
    request.on('end', async () => {
      if (size > LIMIT) return answer(413, { error: 'too large' });
      try {
        read ??= await load(root);
        const layout = read(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (layout?.station.toLowerCase() !== site) return answer(422, { error: `not a layout of ${site}` });
        writeFileSync(file, layout.text);

        return answer(200, { file: `src/site3d/layout/${site}.json` });
      } catch (error) {
        return answer(422, { error: String(error.message ?? error) });
      }
    });
  };
}
