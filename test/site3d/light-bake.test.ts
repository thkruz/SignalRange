// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type LightRecord, lightRecord, staleLight } from '@app/site3d/editor/light';
import { bakeWords } from '@app/site3d/editor/light-bake';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { roomsToBake } from '../../scripts/site3d-bake-rooms';
import { BAKE_PATH, lightBake } from '../../scripts/site3d-bake-server.mjs';

const json = <T>(file: string): T => JSON.parse(readFileSync(join(process.cwd(), file), 'utf8')) as T;

describe('the light bake on the local server', () => {
  let root: string;
  let server: Server;
  let end: (result: { code: number; message: string }) => void;
  const run = vi.fn(
    () =>
      new Promise<{ code: number; message: string }>((done) => {
        end = done;
      })
  );
  const ask = (path: string, method = 'GET', headers: Record<string, string> = {}, body = ''): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      const sent = request({ port, host: '127.0.0.1', path, method, headers: { 'Content-Type': 'application/json', ...headers } }, (response) => {
        let text = '';
        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
      });
      sent.on('error', reject);
      sent.end(body);
    });
  const state = async (site: string) => JSON.parse((await ask(`${BAKE_PATH}${site}`)).text);

  beforeEach(async () => {
    run.mockClear();
    root = mkdtempSync(join(tmpdir(), 'light-bake-'));
    mkdirSync(join(root, 'src/site3d/layout'), { recursive: true });
    mkdirSync(join(root, 'public/cctv/galway/indoor'), { recursive: true });
    for (const s of ['vt-01', 'gw-01']) {
      writeFileSync(join(root, `src/site3d/layout/${s}-light.json`), '{"clock.1":"clock 1,2,3"}');
      writeFileSync(join(root, `src/site3d/layout/${s}-site.json`), '{}');
    }
    writeFileSync(join(root, 'public/cctv/galway/indoor/rooms.json'), '{"now":true}');
    const handle = lightBake({ root, run });
    server = createServer((req, res) => handle(req, res, () => res.writeHead(404).end()));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });

  afterEach(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('starts one bake at a time and tells how it goes', async () => {
    expect((await state('gw-01')).state).toBe('idle');
    expect((await ask(`${BAKE_PATH}gw-01`, 'POST', {}, '{"site":"x; calc"}')).status).toBe(202);
    expect(run).toHaveBeenCalledWith(root, 'gw-01');
    expect((await state('gw-01')).state).toBe('running');
    expect((await ask(`${BAKE_PATH}gw-01`, 'POST')).status).toBe(409);
    expect((await ask(`${BAKE_PATH}vt-01`, 'POST')).status).toBe(409);
    end({ code: 0, message: 'done in 9 s' });
    await vi.waitFor(async () => expect(await state('gw-01')).toMatchObject({ state: 'done', message: 'done in 9 s', light: { 'clock.1': 'clock 1,2,3' } }));
  });

  it('tells of a failed bake, and another one can be started', async () => {
    await ask(`${BAKE_PATH}vt-01`, 'POST');
    end({ code: 1, message: 'failed: no graphics card' });
    await vi.waitFor(async () => expect(await state('vt-01')).toMatchObject({ state: 'failed', message: 'failed: no graphics card' }));
    expect((await ask(`${BAKE_PATH}vt-01`, 'POST')).status).toBe(202);
  });

  it('starts nothing for any other name, page or method', async () => {
    const statuses = await Promise.all([
      ask(`${BAKE_PATH}vt-01%20--all`, 'POST'),
      ask(`${BAKE_PATH}..%2Fvt-01`, 'POST'),
      ask(`${BAKE_PATH}toString`, 'POST'),
      ask(`${BAKE_PATH}vt-01`, 'POST', { Origin: 'http://elsewhere.example' }),
      ask(`${BAKE_PATH}vt-01`, 'POST', { Host: 'elsewhere.example' }),
      ask(`${BAKE_PATH}vt-01`, 'POST', { 'Content-Type': 'text/plain' }),
      ask(`${BAKE_PATH}vt-01`, 'PUT'),
    ]);

    expect(statuses.map((s) => s.status)).toEqual([404, 404, 404, 403, 403, 415, 405]);
    expect(run).not.toHaveBeenCalled();
  });

  it('goes on without a light record to read', async () => {
    rmSync(join(root, 'src/site3d/layout/vt-01-light.json'));
    expect((await ask(`${BAKE_PATH}vt-01`)).status).toBe(404);
    expect((await ask(`${BAKE_PATH}gw-01`)).status).toBe(200);
  });

  it('answers the light files as they are now, and no other file', async () => {
    expect((await ask('/cctv/galway/indoor/rooms.json')).text).toBe('{"now":true}');
    expect((await ask('/cctv/galway/indoor/../../../src/site3d/layout/vt-01-light.json')).status).toBe(404);
  });
});

describe('which rooms are baked again', () => {
  const catalog = json<PartsCatalog>('src/site3d/catalog/parts-catalog.json');
  const layout = json<SiteLayout>('src/site3d/layout/gw-01.json');
  const baked: LightRecord = lightRecord(layout, catalog);
  const moved = (model: string, by: number): SiteLayout => ({
    ...layout,
    items: layout.items.map((i) => (i.model === model ? { ...i, at: [i.at[0] + by, i.at[1], i.at[2]] } : i)),
  });
  const rooms = (now: SiteLayout) => roomsToBake(staleLight(baked, now, catalog), baked, now, catalog);

  it('bakes nothing when nothing changed, and only the room of a moved lamp', () => {
    expect(rooms(layout)).toEqual([]);
    expect(rooms(moved('floor-lamp', 0.2))).toEqual(['ops-room']);
  });

  it('bakes both rooms for a part that went from one to the other', () => {
    expect(rooms(moved('floor-lamp', 5))).toEqual(['ops-room', 'room']);
  });
});

describe('what the editor says of the light', () => {
  const at = { message: 'no card', since: 0, light: {} };

  it('tells needed, running, failed and done', () => {
    expect(bakeWords(undefined, 2, 0).state).toBe('needed');
    expect(bakeWords({ ...at, state: 'running' }, 2, 120_000)).toMatchObject({ state: 'running', text: expect.stringContaining('2 min') });
    expect(bakeWords({ ...at, state: 'failed' }, 2, 0).text).toContain('no card');
    // A change after a good bake needs the next one
    expect(bakeWords({ ...at, state: 'done' }, 1, 0).state).toBe('needed');
    expect(bakeWords({ ...at, state: 'done' }, 0, 0).state).toBe('done');
  });
});
