// @vitest-environment node
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { layoutSave, SAVE_PATH } from '../../scripts/site3d-layout-save.mjs';

const root = process.cwd();
const real = join(root, 'src/site3d/layout/vt-01.json');
const text = readFileSync(real, 'utf8');
let folder: string;
let server: Server;

const send = (site: string, body: string, headers: Record<string, string> = {}, method = 'POST'): Promise<number> =>
  new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const sent = request({ port, host: '127.0.0.1', path: `${SAVE_PATH}${site}`, method, headers: { 'Content-Type': 'application/json', ...headers } }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode ?? 0));
    });
    sent.on('error', reject);
    sent.end(body);
  });

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'layout-save-'));
  copyFileSync(real, join(folder, 'vt-01.json'));
  const handle = layoutSave({ root, folder });
  server = createServer((req, res) => handle(req, res, () => res.writeHead(404).end()));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});

afterAll(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('the dev server save of a layout', () => {
  it('writes the canonical text of a layout that parses', async () => {
    const moved = JSON.parse(text);
    moved.racks[0].label = 'Changed';

    expect(await send('vt-01', JSON.stringify(moved))).toBe(200);
    expect(readFileSync(join(folder, 'vt-01.json'), 'utf8')).toContain('"Changed"');
    expect(await send('vt-01', JSON.stringify(JSON.parse(text)))).toBe(200);
    expect(readFileSync(join(folder, 'vt-01.json'), 'utf8')).toBe(text);
  }, 30_000);

  it('refuses everything else', async () => {
    expect(await send('vt-01', '{"version":1}')).toBe(422);
    expect(await send('vt-01', 'not json')).toBe(422);
    expect(await send('parts-catalog', text)).toBe(404);
    expect(await send('..%2Fvt-01', text)).toBe(400);
    expect(await send('../vt-01', text)).toBe(400);
    expect(await send('vt-01', text, { Origin: 'http://elsewhere.example' })).toBe(403);
    expect(await send('vt-01', text, { Host: 'elsewhere.example' })).toBe(403);
    expect(await send('vt-01', text, { 'Content-Type': 'text/plain' })).toBe(415);
    expect(await send('vt-01', text, {}, 'PUT')).toBe(405);
    expect(readFileSync(join(folder, 'vt-01.json'), 'utf8')).toBe(text);
  });
});
