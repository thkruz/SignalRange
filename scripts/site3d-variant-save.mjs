/**
 * The level editor's deliberate faults, on the dev server and on a trial server with `--save-layouts`; no build has it.
 * GET /__site3d/variant/ answers every variant by its id, because a built copy knows only those it was built with.
 * POST /__site3d/variant/<id> writes `layout/variants/<id>.json`, and nothing else: the folder is fixed and the id fits a
 * pattern. With `?new` a present file is refused.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { isLocal } from './site3d-layout-save.mjs';

export const VARIANT_PATH = '/__site3d/variant/';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const LIMIT = 20_000;

const load = async () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), '../src/site3d/faults/variant.ts');
  const { readVariant } = await tsImport(file.replaceAll('\\', '/').replace(/^(?=[A-Z]:)/iu, 'file:///'), import.meta.url);

  return readVariant;
};

/** @param reader Loads what reads a variant. `folder` and `reader` are for the test. */
export function variantSave({ root, folder = join(root, 'src/site3d/layout/variants'), reader = load }) {
  const all = () =>
    Object.fromEntries(
      (existsSync(folder) ? readdirSync(folder) : [])
        .filter((file) => file.endsWith('.json') && ID.test(file.slice(0, -'.json'.length)))
        .map((file) => [file.slice(0, -'.json'.length), JSON.parse(readFileSync(join(folder, file), 'utf8'))])
    );
  const write = async (id, isNew, value) => {
    const variant = (await reader())(value);
    if (!variant) return [422, { error: 'it is not a variant' }];
    if (!existsSync(join(folder, `../${variant.station.toLowerCase().replace(/[^a-z0-9-]/gu, '')}-site.json`))) return [422, { error: `there is no station ${variant.station}` }];
    const file = join(folder, `${id}.json`);
    if (isNew && existsSync(file)) return [409, { error: 'there is a variant of that name already' }];
    mkdirSync(folder, { recursive: true });
    const part = `${file}.tmp`;
    try {
      writeFileSync(part, `${JSON.stringify(variant, null, 2)}\n`);
      renameSync(part, file);
    } finally {
      rmSync(part, { force: true });
    }

    return [200, { file: `src/site3d/layout/variants/${id}.json` }];
  };

  return (request, response, next) => {
    const { pathname, searchParams } = new URL(request.url ?? '', 'http://x');
    if (!pathname.startsWith(VARIANT_PATH)) return next();
    const answer = (status, body) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(body));
    };
    if (!isLocal(request)) return answer(403, { error: 'only from this machine' });
    const id = pathname.slice(VARIANT_PATH.length);
    if (request.method === 'GET' && id === '') {
      try {
        return answer(200, all());
      } catch {
        return answer(500, { error: 'a file of the variants cannot be read' });
      }
    }
    if (request.method !== 'POST') return answer(405, { error: 'POST only' });
    if (!String(request.headers['content-type']).startsWith('application/json')) return answer(415, { error: 'JSON only' });
    if (!ID.test(id) || id.length > 60) return answer(400, { error: 'not a name for a variant' });
    let text = '';
    request.on('data', (chunk) => {
      if (text.length <= LIMIT) text += chunk;
    });
    request.on('end', async () => {
      let value;
      try {
        if (text.length > LIMIT) throw new Error('too long');
        value = JSON.parse(text);
      } catch {
        return answer(400, { error: 'not a variant' });
      }
      try {
        return answer(...(await write(id, searchParams.has('new'), value)));
      } catch (error) {
        return answer(500, { error: `the file could not be written (${error.code ?? error.message})` });
      }
    });
  };
}
