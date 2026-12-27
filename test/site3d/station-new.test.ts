// @vitest-environment node
/**
 * @file station-new.test - A station made from another is new files and nothing else
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cctvSiteFor } from '@app/cctv/cctv-sites';
import type { RoomsFile } from '@app/cctv/indoor/furnish';
import { RoomFiles } from '@app/cctv/indoor/room-files';
import { roomsSiteOf } from '@app/cctv/indoor/room-plan';
import { placementOf } from '@app/site3d/cables/placement';
import rawCatalog from '@app/site3d/catalog/parts-catalog.json';
import { checkLayout } from '@app/site3d/editor/station-plan/check-layout';
import { layoutText } from '@app/site3d/layout/layout-text';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { parseLayout } from '@app/site3d/layout/validate';
import { SITES, siteOfAssets, stationSite } from '@app/site3d/sites';
import { stationNew, stationsIn, whyNot } from '../../scripts/site3d-station-new.mjs';

const catalog = rawCatalog as unknown as PartsCatalog;
const LAYOUTS = 'src/site3d/layout';
const text = (folder: string, name: string): string => readFileSync(join(folder, name), 'utf8');

describe('the files of a new station', () => {
  let folder: string;
  let server: Server;
  let port: number;
  const ask = (path: string, method = 'GET', body = '', type = 'application/json'): Promise<{ status?: number; body: string }> =>
    new Promise((done, fail) => {
      const sent = request({ port, host: '127.0.0.1', path: `/__site3d/station/${path}`, method, headers: { 'Content-Type': type } }, (response) => {
        let read = '';
        response.on('data', (part) => {
          read += part;
        });
        response.on('end', () => done({ status: response.statusCode, body: read }));
      });
      sent.on('error', fail);
      sent.end(body);
    });
  const post = (from: string, body: unknown, type?: string) => ask(from, 'POST', JSON.stringify(body), type);

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'station-new-'));
    for (const file of readdirSync(LAYOUTS).filter((f) => /^(?:vt|gw)-01.*\.json$/u.test(f))) copyFileSync(join(LAYOUTS, file), join(folder, file));
    const reader = async () => (value: unknown) => {
      const read = parseLayout(value, catalog);

      return read.ok ? { station: read.layout.station, text: layoutText(read.layout) } : null;
    };
    const handle = stationNew({ root: '', folder, reader });
    server = createServer((message, response) => handle(message, response, () => response.writeHead(418).end()));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it('refuses what is no id, no name or a present station', () => {
    for (const id of ['sh-02', 'SH-2', '../X-01', 'SH-02/..', '', undefined, 'VT-01.json']) expect(whyNot({ id, name: 'Test' })).toContain('the id has to be');
    for (const name of ['', ' Shetland', '<b>x', 'a'.repeat(41), undefined]) expect(whyNot({ id: 'SH-02', name })).toContain('the name has to begin');
    expect(whyNot({ id: 'GW-01', name: 'Test' }, ['gw-01'])).toBe('there is a station GW-01 already');
    expect(whyNot({ id: 'SH-02', name: 'Shetland' }, ['gw-01'])).toBeUndefined();
  });

  it('copies layout, cables and light, and leaves every present file as it is', async () => {
    const before = readdirSync(folder).map((f) => [f, text(folder, f)]);
    expect((await post('gw-01', { id: 'XX-90', name: 'Trial', folder: '../../elsewhere' })).status).toBe(201);

    expect(readdirSync(folder)).toHaveLength(before.length + 4);
    for (const [file, old] of before) expect(text(folder, file)).toBe(old);
    expect(stationsIn(folder)).toEqual(['gw-01', 'vt-01', 'xx-90']);
    const { station, like, racks, ...rest } = JSON.parse(text(folder, 'xx-90.json')) as SiteLayout;
    const { station: _, racks: oldRacks, ...oldRest } = JSON.parse(text(folder, 'gw-01.json')) as SiteLayout;
    expect([station, like]).toEqual(['XX-90', 'GW-01']);
    expect(rest).toEqual(oldRest);
    expect(racks.map((r) => r.label)).toEqual(oldRacks.map((r) => r.label.replace('GW-01', 'XX-90')));
    for (const kind of ['cables', 'light']) expect(text(folder, `xx-90-${kind}.json`)).toBe(text(folder, `gw-01-${kind}.json`));
    expect(JSON.parse(text(folder, 'xx-90-site.json'))).toEqual({ name: 'Trial', assets: 'cctv/galway/indoor/', hasModeledCables: false, from: 'gw-01' });

    expect((await post('gw-01', { id: 'XX-90', name: 'Again' })).status).toBe(422);
    const copy = JSON.parse((await ask('xx-90')).body);
    expect(copy.layout.station).toBe('XX-90');
  });

  it('answers for present stations only', async () => {
    expect((await post('xx-91', { id: 'XX-92', name: 'Trial' })).status).toBe(404);
    expect((await ask('..%2fgw-01')).status).toBe(404);
    expect((await post('gw-01', { id: 'XX-92', name: 'Trial' }, 'text/plain')).status).toBe(415);
    expect((await post('gw-01', { id: 'XX-92', name: 'x'.repeat(2000) })).status).toBe(400);
  });
});

describe('a copied station in the game', () => {
  const antenna = { band: 'Ku', diameter: 4 } as const;
  const gw = SITES['gw-01'];

  beforeAll(async () => {
    const layout = { ...(await gw.layout()), station: 'XX-90', like: 'GW-01' };
    SITES['xx-90'] = stationSite({ site: { name: 'Trial', assets: gw.assets, hasModeledCables: false, from: 'gw-01' }, layout, cables: gw.savedChoices, light: gw.light });
  });
  afterAll(() => {
    delete SITES['xx-90'];
  });

  it('has its own rooms in the yard of its source, with models that both share', () => {
    const site = cctvSiteFor('XX-90', 0, antenna);
    expect(site).toMatchObject({ station: 'XX-90', assets: 'galway/', rooms: 'galway/indoor/' });
    expect(roomsSiteOf(site!)).toBe(SITES['xx-90']);
    expect(roomsSiteOf(cctvSiteFor('GW-01', 0, antenna)!)).toBe(gw);
    expect(siteOfAssets(gw.assets)).toBe(gw);
  });

  it('keeps the worktops and the station check of its source', async () => {
    const [copy, source] = await Promise.all([SITES['xx-90'].layout(), gw.layout()]);
    expect(placementOf(copy, catalog).bodies).toEqual(placementOf(source, catalog).bodies);
    expect(checkLayout(copy, catalog)).toEqual(checkLayout(source, catalog));
  });

  it('takes a file from its own folder, then from its source, then from the station that one shares with', () => {
    const plan = { shared: { from: 'galway/indoor/', own: ['surfaces/room-light'], shared: { from: 'vermont/indoor/', own: ['models/room'] } } } as unknown as RoomsFile;
    const files = new RoomFiles('/cctv/xx-90/indoor/', plan, {} as SiteLayout, catalog);
    expect(['surfaces/room-light.webp', 'models/room.glb', 'models/rack.glb'].map(files.url)).toEqual([
      '/cctv/xx-90/indoor/surfaces/room-light.webp',
      '/cctv/galway/indoor/models/room.glb',
      '/cctv/vermont/indoor/models/rack.glb',
    ]);
  });
});

describe('the stations that were there', () => {
  it('are built from their files as they are', async () => {
    const facts = { 'vt-01': ['Vermont', 'cctv/vermont/indoor/', true], 'gw-01': ['Galway', 'cctv/galway/indoor/', false] } as const;
    for (const [id, about] of Object.entries(facts)) {
      const file = JSON.parse(text(LAYOUTS, `${id}.json`)) as SiteLayout;
      const site = SITES[id];
      expect([site.name, site.assets, site.hasModeledCables, site.from]).toEqual([...about, undefined]);
      expect(await site.layout()).toEqual(file);
      expect(site.rooms).toEqual({ ...file.shape, spots: file.spots });
      expect(await site.savedChoices()).toEqual(JSON.parse(text(LAYOUTS, `${id}-cables.json`)));
      expect(file.like).toBeUndefined();
    }
  });
});
