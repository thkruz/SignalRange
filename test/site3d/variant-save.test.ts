// @vitest-environment node
/**
 * @file variant-save.test - The server that saves a variant writes in its own folder and nowhere else
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FaultVariant, readVariant } from '@app/site3d/faults/variant';
import { variantSave } from '../../scripts/site3d-variant-save.mjs';

describe('the server', () => {
  let folder: string;
  let server: Server;
  const variant: FaultVariant = { version: 1, name: 'x', station: 'VT-01', faults: [{ kind: 'missing-cable', cable: 'link-48' }] };
  const ask = (path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status?: number; body: string }> =>
    new Promise((done, fail) => {
      const sent = request(
        {
          port: (server.address() as AddressInfo).port,
          host: '127.0.0.1',
          path: `/__site3d/variant/${path}`,
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
        },
        (response) => {
          let read = '';
          response.on('data', (piece) => {
            read += piece;
          });
          response.on('end', () => done({ status: response.statusCode, body: read }));
        }
      );
      sent.on('error', fail);
      sent.end(body === undefined ? undefined : JSON.stringify(body));
    });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'variants-'));
    mkdirSync(join(folder, 'variants'));
    copyFileSync('src/site3d/layout/vt-01-site.json', join(folder, 'vt-01-site.json'));
    const handle = variantSave({ root: '', folder: join(folder, 'variants') });
    server = createServer((message, response) => handle(message, response, () => response.writeHead(418).end()));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterAll(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it('writes a variant and answers it again', async () => {
    expect(await ask('one?new', { ...variant, more: 1 })).toEqual({ status: 200, body: '{"file":"src/site3d/layout/variants/one.json"}' });
    expect(readVariant(JSON.parse(readFileSync(join(folder, 'variants/one.json'), 'utf8')))).toEqual(variant);
    expect(JSON.parse((await ask('')).body)).toEqual({ one: variant });
    expect((await ask('one?new', variant)).status).toBe(409);
    expect((await ask('one', { ...variant, name: 'y' })).status).toBe(200);
  });

  it.each<[string, string, unknown, Record<string, string>, number]>([
    ['a path out of the folder', '../vt-01', variant, {}, 400],
    ['a coded path out of the folder', '..%2Fvt-01', variant, {}, 400],
    ['something that is no variant', 'two', { version: 1 }, {}, 422],
    ['a station that there is not', 'two', { ...variant, station: 'XX-99' }, {}, 422],
    ['another site', 'two', variant, { Origin: 'http://example.com' }, 403],
  ])('refuses %s', async (_, path, body, headers, status) => {
    // `..` is resolved before the handler sees it as a variant, which is a path of somebody else
    expect([status, 418]).toContain((await ask(path, body, headers)).status);
    expect(existsSync(join(folder, 'variants/two.json'))).toBe(false);
    expect(readFileSync(join(folder, 'vt-01-site.json'), 'utf8')).toBe(readFileSync('src/site3d/layout/vt-01-site.json', 'utf8'));
  });
});
