/**
 * The level editor's light bake, on the dev server and on a trial server with `--save-layouts` (as the Save of
 * site3d-layout-save.mjs); no build has it. POST starts one fixed command, `scripts/site3d-bake.mts <station>`, with a
 * station that has layout files and nothing else of the request. GET answers how it goes, with the record of the light.
 * It also answers the light pictures as they are in public/ now, because a built copy holds those it was built from.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stationsIn } from './site3d-station-new.mjs';
import { isLocal } from './site3d-layout-save.mjs';

export const BAKE_PATH = '/__site3d/bake/';
const LIGHT_FILE = /^\/(cctv\/[a-z0-9-]+\/indoor\/(?:rooms\.json|shell\.json|surfaces\/(?:ops-)?room-light(?:-night)?\.webp))(?:\?.*)?$/u;

/** Runs the bake and answers its exit code and its last words */
const command = (root, station) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(root, 'node_modules/tsx/dist/cli.mjs'), join(root, 'scripts/site3d-bake.mts'), station], { cwd: root, windowsHide: true });
    let text = '';
    const add = (chunk) => {
      text = `${text}${chunk}`.slice(-4000);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.on('error', (error) => done({ code: 1, message: error.message }));
    child.on('close', (code) => done({ code, message: text.match(/^BAKE (.*)$/gmu)?.at(-1)?.slice(5) ?? 'the bake ended without a word' }));
  });

/**
 * @param root The repository whose light is baked. `run` is for the test.
 * @returns a `(request, response, next)` handler
 */
export function lightBake({ root, run = command }) {
  const states = new Map();
  const idle = { state: 'idle', message: '' };

  return (request, response, next) => {
    const url = request.url ?? '';
    const answer = (status, body) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(body));
    };
    const light = request.method === 'GET' && isLocal(request) ? LIGHT_FILE.exec(url)?.[1] : undefined;
    if (light && existsSync(join(root, 'public', light))) {
      response.setHeader('Content-Type', light.endsWith('.json') ? 'application/json' : 'image/webp');
      response.setHeader('Cache-Control', 'no-store');

      return response.end(readFileSync(join(root, 'public', light)));
    }
    if (!url.startsWith(BAKE_PATH)) return next();
    if (!isLocal(request)) return answer(403, { error: 'only from this machine' });
    const station = stationsIn(join(root, 'src/site3d/layout')).find((name) => name === url.slice(BAKE_PATH.length));
    if (!station) return answer(404, { error: 'no station of that name' });
    if (request.method === 'GET') {
      try {
        return answer(200, { ...(states.get(station) ?? idle), light: JSON.parse(readFileSync(join(root, `src/site3d/layout/${station}-light.json`), 'utf8')) });
      } catch {
        return answer(404, { error: 'no light record to read' });
      }
    }
    if (request.method !== 'POST') return answer(405, { error: 'GET or POST only' });
    if (!String(request.headers['content-type']).startsWith('application/json')) return answer(415, { error: 'JSON only' });
    // Whatever the page sent is not read
    request.resume();
    if ([...states.values()].some(({ state }) => state === 'running')) return answer(409, { error: 'a bake is running already' });
    const since = Date.now();
    states.set(station, { state: 'running', message: '', since });
    run(root, station)
      .catch((error) => ({ code: 1, message: String(error.message ?? error) }))
      .then(({ code, message }) => states.set(station, { state: code === 0 ? 'done' : 'failed', message, since }));

    return answer(202, states.get(station));
  };
}
