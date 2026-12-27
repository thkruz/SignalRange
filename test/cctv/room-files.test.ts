import { bakedMaterial, roomUniforms } from '@app/cctv/indoor/materials';
import { RoomFiles } from '@app/cctv/indoor/room-files';
import { MeshStandardMaterial, Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

const GALWAY = '/cctv/galway/indoor/';
const plan = {
  surfaces: ['room-light', 'room-light-night'],
  prints: [],
  white: { room: 1.2 },
  baked: { day: { view: [1, 2, 3] }, night: { view: [0.1, 0.2, 0.3], white: { room: 1.3 } } },
  shared: { from: 'vermont/indoor/', own: ['models/room', 'surfaces/room-light'] },
};
const answer = (body: string, status = 200, type = 'application/json'): void => {
  vi.stubGlobal('fetch', async () => new Response(body, { status, headers: { 'content-type': type } }));
};

describe('the files of a station with rooms', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('come from its own folder where the plan says so, and from the station it shares with otherwise', async () => {
    answer(JSON.stringify(plan));
    const { url } = await RoomFiles.open(GALWAY);
    expect(url('models/room.glb')).toBe('/cctv/galway/indoor/models/room.glb');
    expect(url('models/rack.glb')).toBe('/cctv/vermont/indoor/models/rack.glb');
    expect(url('textures/cast_rough.webp')).toBe('/cctv/vermont/indoor/textures/cast_rough.webp');
  });

  it('are all its own without a station to share with, and the light is that of Vermont', async () => {
    answer(JSON.stringify({ ...plan, shared: undefined, baked: undefined }));
    const files = await RoomFiles.open('/cctv/vermont/indoor/');
    const uniforms = roomUniforms();
    files.useBake(uniforms);
    expect(files.url('models/rack.glb')).toBe('/cctv/vermont/indoor/models/rack.glb');
    expect(uniforms.bakedDay.value.toArray()).toEqual([3.43, 3.32, 3.29]);
  });

  it('name the drawings and prints of the station it shares with too', async () => {
    const plans: Record<string, object> = {
      '/cctv/galway/indoor/rooms.json': { ...plan, models: ['room', 'rack'], prints: ['rack'] },
      '/cctv/vermont/indoor/rooms.json': { models: ['rack', 'desk-mat'], prints: ['rack', 'shift-notebook'] },
    };
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(plans[url]), { headers: { 'content-type': 'application/json' } }));
    const files = await RoomFiles.open(GALWAY);
    expect(files.plan.models).toEqual(['room', 'rack', 'desk-mat']);
    expect(files.plan.prints).toEqual(['rack', 'shift-notebook']);
    expect(files.url('models/desk-mat.glb')).toBe('/cctv/vermont/indoor/models/desk-mat.glb');
  });

  it('bring the view of the bake by day and by night', async () => {
    answer(JSON.stringify(plan));
    const uniforms = roomUniforms();
    (await RoomFiles.open(GALWAY)).useBake(uniforms);
    expect(uniforms.bakedDay.value.toArray()).toEqual([1, 2, 3]);
    expect(uniforms.bakedNight.value.toArray()).toEqual([0.1, 0.2, 0.3]);
  });

  it.each([
    ['is missing', 'not found', 404, 'text/plain', /are missing/u],
    ['is the front page of the server', '<html></html>', 200, 'text/html', /are missing/u],
    ['is broken', '{"rack":', 200, 'application/json', /cannot be read/u],
  ])('give a reason when the plan %s', async (_, body, status, type, reason) => {
    answer(body, status, type);
    await expect(RoomFiles.open(GALWAY)).rejects.toThrow(reason);
  });
});

describe('baked light', () => {
  const shaderOf = (hasNight: boolean): string => {
    const uniforms = roomUniforms();
    const day = new Texture();
    const light = { day, white: 1, hasSunPatch: !hasNight, ...(hasNight && { night: { map: new Texture(), white: 2 } }) };
    const material = bakedMaterial(new MeshStandardMaterial(), uniforms, light, false);
    const shader = {
      uniforms: {},
      vertexShader: '#include <common>',
      fragmentShader: '#include <common>\nvoid main() {\n#include <lights_fragment_begin>\n#include <lights_fragment_end>',
    };
    material.onBeforeCompile(shader as never, null as never);

    return shader.fragmentShader;
  };

  it('blends day and night where a room has both, without the sun patch of Vermont', () => {
    expect(shaderOf(true)).toContain('nightLightMap');
    expect(shaderOf(true)).not.toContain('bakedPatch(vPlace)');
  });

  it('takes the sun patch out at Vermont, which has one picture', () => {
    expect(shaderOf(false)).not.toContain('nightLightMap');
    expect(shaderOf(false)).toContain('bakedPatch(vPlace)');
  });
});
