import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { cctvSiteFor } from '@app/cctv/cctv-sites';
import { joinGeometries } from '@app/cctv/indoor/join-meshes';
import { liveStates } from '@app/cctv/indoor/live-states';
import { type OutdoorLight, roomLight } from '@app/cctv/indoor/room-light';
import { EQUIPMENT_ROOM, GRAVEL, OPS_ROOM, ROOM_DOOR, roomsToYard, SHELTER_FLOOR } from '@app/cctv/indoor/room-plan';
import { isSame } from '@app/cctv/indoor/room-unit';
import { SPOTS } from '@app/cctv/indoor/spots';
import { boardStates, type StationBoard, thinTrace } from '@app/cctv/indoor/station-board';
import { Walk } from '@app/cctv/indoor/walk';
import { handTurns, WallClock } from '@app/cctv/indoor/wall-clock';
import { GLASS, standAtWindow, windowInPicture } from '@app/cctv/indoor/window-view';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { BufferAttribute, Group, Matrix4, Mesh, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

const vermont = cctvSiteFor('VT-01', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK)!;
const toYard = roomsToYard(vermont)!;
const eyeAt = (id: string): PerspectiveCamera => {
  const camera = new PerspectiveCamera(54, 16 / 9, 0.05, 60);
  const walk = new Walk();
  walk.go(id, true);
  walk.apply(camera);

  return camera;
};
const inPicture = (camera: PerspectiveCamera, at: Vector3): Vector3 => at.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);

describe('where the rooms are', () => {
  it('puts the floor of the rooms on the shelter in the yard', () => {
    const { shelter } = vermont;
    const middle = new Vector3(0, 0, 0).applyMatrix4(toYard);
    expect(middle.x).toBeCloseTo(shelter!.east);
    expect(middle.y).toBeCloseTo(GRAVEL + SHELTER_FLOOR);
    expect(middle.z).toBeCloseTo(-shelter!.north);
  });

  it('keeps every corner of the rooms inside the fence', () => {
    const { west, east, south, north } = vermont.yard;
    for (const x of [OPS_ROOM.west, EQUIPMENT_ROOM.east]) {
      for (const z of [OPS_ROOM.north, OPS_ROOM.south]) {
        const corner = new Vector3(x, 0, z).applyMatrix4(toYard);
        expect(corner.x).toBeGreaterThan(west + 1);
        expect(corner.x).toBeLessThan(east - 1);
        expect(-corner.z).toBeGreaterThan(south + 1);
        expect(-corner.z).toBeLessThan(north - 1);
      }
    }
  });

  it('turns the window of the operations room toward the first dish', () => {
    const glass = new Vector3((GLASS.left + GLASS.right) / 2, 1.5, GLASS.z).applyMatrix4(toYard);
    const out = new Vector3(0, 0, 1).transformDirection(toYard);
    const toDish = new Vector3(0, glass.y, 0).sub(glass).normalize();
    expect(out.dot(toDish)).toBeGreaterThan(0.5);
  });

  it('has no rooms at the other stations', () => {
    const maine = cctvSiteFor('ME-02', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK);
    expect(maine?.rooms).toBeUndefined();
    expect(roomsToYard({ shelter: undefined, rooms: undefined })).toBeNull();
  });
});

describe('light in the operations room', () => {
  const noon: OutdoorLight = { sky: [0.3, 0.4, 0.6], direct: [3, 2.9, 2.7], height: 0.9 };
  const night: OutdoorLight = { sky: [0.001, 0.001, 0.002], direct: [0.002, 0.002, 0.003], height: 0.4 };
  const clear = { overcast: 0, fog: 0, snowCover: 0, areLampsOn: false };
  const sum = (light: readonly number[]): number => light.reduce((a, b) => a + b, 0);

  it('falls with overcast, passing clouds, fog and night', () => {
    const { daylight, beam } = roomLight(clear, noon);
    for (const darker of [roomLight({ ...clear, overcast: 1 }, noon), roomLight({ ...clear, fog: 0.8 }, noon), roomLight(clear, noon, 0.3), roomLight(clear, night)]) {
      expect(sum(darker.beam)).toBeLessThan(sum(beam));
      expect(sum(darker.daylight)).toBeLessThan(sum(daylight));
    }
  });

  it('rises when snow on the ground throws the light back up', () => {
    expect(sum(roomLight({ ...clear, snowCover: 1 }, noon).daylight)).toBeGreaterThan(sum(roomLight(clear, noon).daylight));
  });

  it('gets nothing off the ground from a sun below the horizon', () => {
    const low = roomLight(clear, { ...noon, height: -0.2 });
    expect(sum(low.daylight)).toBeLessThan(sum(roomLight(clear, noon).daylight));
    expect(Math.min(...low.daylight)).toBeGreaterThan(0);
  });

  it('turns the office lights all the way up at night', () => {
    expect(roomLight({ ...clear, areLampsOn: true }, night).lamps).toBe(1);
    expect(roomLight(clear, noon).lamps).toBeLessThan(1);
  });
});

describe('the view through the window', () => {
  it('covers only the part of the picture with the window in it', () => {
    const area = windowInPicture(eyeAt('operations'), 1600, 900)!;
    expect(area.width).toBeGreaterThan(100);
    expect(area.width).toBeLessThan(1600);
    expect(area.x + area.width).toBeLessThanOrEqual(1600);
    expect(area.y + area.height).toBeLessThanOrEqual(900);
  });

  it('is not drawn at all with the back to it', () => {
    expect(windowInPicture(eyeAt('workstation'), 1600, 900)).toBeNull();
  });

  const standing = (x: number, z: number, yaw: number): PerspectiveCamera => {
    const eye = new PerspectiveCamera(54, 16 / 9, 0.02, 60);
    eye.position.set(x, 1.62, z);
    eye.rotation.set(0, yaw, 0);
    eye.updateMatrixWorld(true);

    return eye;
  };

  it('leaves out nothing of the glass that shows through the way between the rooms', () => {
    const { x: wall, z: middle, width } = ROOM_DOOR;
    let shown = 0;
    for (const x of [-3.7, -3, -1, 1, 3.5]) {
      for (const z of [-1.2, -0.4, 0.4, 1, 1.4]) {
        for (const yaw of [0.6, 1.1, Math.PI / 2, 2, 2.5]) {
          const eye = standing(x, z, yaw);
          const area = windowInPicture(eye, 1600, 900);
          for (let i = 0; i <= 10; i++) {
            const glass = new Vector3(GLASS.left + ((GLASS.right - GLASS.left) * i) / 10, 1.4, GLASS.z);
            const atWall = z + ((glass.z - z) * (x - wall)) / (x - glass.x);
            if (Math.abs(atWall - middle) > width / 2) continue;
            const p = inPicture(eye, glass);
            const isBehind = glass.clone().applyMatrix4(eye.matrixWorldInverse).z > 0;
            if (isBehind || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
            shown++;
            const px = (p.x / 2 + 0.5) * 1600;
            const py = (p.y / 2 + 0.5) * 900;
            expect(area && px >= area.x && px <= area.x + area.width && py >= area.y && py <= area.y + area.height).toBe(true);
          }
        }
      }
    }
    expect(shown).toBeGreaterThan(50);
  });

  it('is not drawn when the wall between the rooms hides it', () => {
    expect(windowInPicture(standing(0, 1.5, Math.PI / 2 + 0.3), 1600, 900)).toBeNull();
    expect(windowInPicture(standing(2, 1.5, Math.PI / 2), 1600, 900)).toBeNull();
  });

  it('shows a point outside at the same place in the picture as the room would', () => {
    const eye = eyeAt('window');
    const yard = new PerspectiveCamera();
    standAtWindow(yard, eye, toYard);
    for (const outside of [new Vector3(-6, 1, 8), new Vector3(-3, 4, 30)]) {
      const room = inPicture(eye, outside);
      const seen = inPicture(yard, outside.clone().applyMatrix4(toYard));
      expect(seen.x).toBeCloseTo(room.x, 4);
      expect(seen.y).toBeCloseTo(room.y, 4);
    }
  });

  it('cuts the yard off at the glass, so no rain falls in the room', () => {
    const yard = new PerspectiveCamera();
    standAtWindow(yard, eyeAt('window'), toYard);
    const depth = (z: number): number => inPicture(yard, new Vector3(-7.2, 1.6, z).applyMatrix4(toYard)).z;
    expect(depth(GLASS.z - 0.1)).toBeLessThan(-1);
    expect(depth(GLASS.z + 0.1)).toBeGreaterThan(-1);
    expect(depth(GLASS.z + 900)).toBeLessThan(1);
  });
});

describe('walking through the rooms', () => {
  it('goes between the rooms through the door, and nowhere through a wall', () => {
    const walk = new Walk();
    walk.go('racks');
    let isCrossed = false;
    for (let i = 0; i < 400 && walk.isWalking; i++) {
      const before = walk.position.x;
      walk.tick(1 / 60);
      const { x, z } = walk.position;
      if (before < ROOM_DOOR.x && x >= ROOM_DOOR.x) {
        isCrossed = true;
        expect(Math.abs(z - ROOM_DOOR.z)).toBeLessThan(ROOM_DOOR.width / 2);
      }
    }
    expect(isCrossed).toBe(true);
    expect(walk.isWalking).toBe(false);
    expect(walk.position.distanceTo(new Vector3(...SPOTS.find((s) => s.id === 'racks')!.eye))).toBeLessThan(1e-9);
  });

  it('moves only the feet when the player keeps their view, and lets them look round on the way', () => {
    const walk = new Walk();
    walk.look(1, 0.2);
    const { yaw, pitch } = walk;
    walk.go('racks', false, 'keep');
    expect(walk.aim).toEqual({ yaw, pitch });
    for (let i = 0; i < 20; i++) walk.tick(1 / 60);
    expect([walk.yaw, walk.pitch]).toEqual([yaw, pitch]);
    walk.look(0.5, 0);
    for (let i = 0; i < 400 && walk.isWalking; i++) walk.tick(1 / 60);
    expect(walk.isWalking).toBe(false);
    expect(walk.yaw).toBeCloseTo(yaw + 0.5, 9);
    expect(walk.position.distanceTo(new Vector3(...SPOTS.find((s) => s.id === 'racks')!.eye))).toBeLessThan(1e-9);
  });

  it('steps round all the spots and back', () => {
    const walk = new Walk();
    walk.step(-1, true);
    expect(walk.spot.id).toBe(SPOTS.at(-1)?.id);
    walk.step(1, true);
    expect(walk.spot.id).toBe(SPOTS[0].id);
    expect(walk.go('roof')).toBe(false);
  });

  it('stops looking up before the head goes over backward', () => {
    const walk = new Walk();
    walk.look(0, 9);
    expect(walk.pitch).toBeLessThan(Math.PI / 2);
    walk.look(0, -9);
    expect(walk.pitch).toBeGreaterThan(-Math.PI / 2);
  });

  it('stands inside a room at every spot', () => {
    for (const { room, eye } of SPOTS) {
      const { west, east, north, south } = room === 'equipment' ? EQUIPMENT_ROOM : OPS_ROOM;
      expect(eye[0]).toBeGreaterThan(west);
      expect(eye[0]).toBeLessThan(east);
      expect(eye[2]).toBeGreaterThan(north);
      expect(eye[2]).toBeLessThan(south);
    }
  });
});

describe('joined models', () => {
  it('keeps the front of a mirrored part in front', () => {
    const plane = new PlaneGeometry(2, 2);
    const joined = joinGeometries([
      { geometry: plane, matrix: new Matrix4() },
      { geometry: plane, matrix: new Matrix4().makeScale(-1, 1, 1).setPosition(5, 0, 0) },
    ]);
    const { position, normal } = joined.attributes;
    expect(position.count).toBe(8);
    for (let i = 0; i < joined.index!.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, joined.index!.getX(i + k)));
      const front = b.sub(a).cross(c.sub(a)).normalize();
      expect(front.dot(new Vector3().fromBufferAttribute(normal, joined.index!.getX(i)))).toBeCloseTo(1);
    }
  });

  it('keeps the painted colors, and leaves a mesh without them white', () => {
    const plain = new PlaneGeometry(1, 1);
    const painted = new PlaneGeometry(1, 1);
    painted.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(0.25), 3));
    const parts = [plain, painted].map((geometry) => ({ geometry, matrix: new Matrix4() }));
    const { color } = joinGeometries(parts, false, true).attributes;
    expect([color.getX(0), color.getX(4), color.getZ(7)]).toEqual([1, 0.25, 0.25]);
    expect(joinGeometries(parts).attributes.color).toBeUndefined();
  });
});

describe('what the equipment shows', () => {
  const state = (s: object): { state: object } => ({ state: s });

  it('follows the antenna, the amplifiers and the modems of the game', () => {
    const ifSignal = { power: -20 };
    const station = {
      antennas: [state({ azimuth: -206.8, elevation: 35, polarization: 0, isPowered: true, trackingMode: 'manual', beaconCN: 9.4, isBeaconLocked: true, targetSatelliteId: 7 })],
      rfFrontEnds: [{ ...state({ hpa: { isHpaEnabled: true }, buc: {}, gpsdo: { isLocked: true }, agc: { isPowered: true } }), hpaModule: state({ isPowered: false }) }],
      transmitters: [state({ modems: [{ modem_number: 2, isPowered: true, isFaulted: false, ifSignal }] })],
      receivers: [
        { state: { modems: [{ isPowered: true }, { isPowered: false }] }, getSignalsInBandwidth: () => ({ hasCarrier: true, hasLock: true }) },
        { state: { modems: [{ isPowered: false }] }, getSignalsInBandwidth: () => ({ hasCarrier: true, hasLock: true }) },
      ],
    } as unknown as GroundStation;
    const states = liveStates(station, (id) => `SAT ${id}`);
    expect(states.acu).toMatchObject({ isPowered: true, beaconCN: 9.4, lock: 'LOCKED', target: 'SAT 7' });
    expect(states.acu.azimuth).toBeCloseTo(153.2);
    expect(states['hpa.A']).toMatchObject({ isHpaEnabled: true, isRadiating: false });
    // The amplifier of this station has no power, so the air intake shuts
    expect(states.room).toEqual({ isAirMoving: false });
    expect(states['tx-modem.2']).toMatchObject({ isPowered: true });
    expect(states['hpa.B']).toEqual({ isKnown: false });
    expect(states['hpa-power.B']).toEqual({ isPowered: false });
    expect(states['redundancy-controller']).toEqual({ isRemote: true, faults: [], isSecondUnitKnown: false, isLnbKnown: false, isModeKnown: false });
    expect(states['rx-modem.A']).toEqual({
      isPowered: true,
      receivers: [
        { hasCarrier: true, hasLock: true },
        { hasCarrier: false, hasLock: false },
      ],
    });
    expect(states['rx-modem.B']).toMatchObject({ isPowered: false });
    // The game changes its objects in place, and the unit has to see that
    ifSignal.power = -10;
    expect(isSame(states['tx-modem.2'], liveStates(station)['tx-modem.2'])).toBe(false);
  });

  it('puts the Local switch and a trip of the amplifier on the redundancy controller', () => {
    const station = {
      antennas: [],
      rfFrontEnds: [{ ...state({ hpa: {}, buc: {}, gpsdo: {}, agc: {} }), hpaModule: { state: {}, isLocal: true, isTripped: true } }],
      transmitters: [],
      receivers: [],
    };
    const states = liveStates(station as unknown as GroundStation);
    expect(states['redundancy-controller']).toMatchObject({ isRemote: false, faults: ['Summary', 'Unit 1'] });
  });

  it('leaves everything idle at a station without equipment', () => {
    expect(liveStates({ antennas: [], rfFrontEnds: [], transmitters: [], receivers: [] })).toEqual({});
  });
});

describe('the clock on the wall', () => {
  it('turns its hands to the time of the game', () => {
    const at = handTurns(Date.UTC(2026, 11, 23, 15, 30, 45, 900));
    expect(at.hours * 12).toBeCloseTo(3.5125, 3);
    expect(at.minute * 60).toBeCloseTo(30.75);
    expect(at.second * 60).toBeCloseTo(45);
  });

  it('allows for the time at which the model was made', () => {
    // A hand that points to three in the model, on a clock that hangs on a wall facing west
    const hand = new Group();
    hand.name = 'wall_clock_minute_hand';
    hand.add(new Mesh(new PlaneGeometry(1, 0.02).translate(0.4, 0, 0)));
    const model = new Group();
    model.rotation.y = -Math.PI / 2;
    model.add(hand);
    const room = new Group();
    model.updateMatrixWorld(true);
    const clock = new WallClock();
    clock.add(hand, room);
    clock.set(Date.UTC(2026, 11, 23, 15, 0));
    room.updateMatrixWorld(true);
    const tip = new Vector3(0.9, 0, 0).applyMatrix4(hand.matrixWorld);
    expect(tip.y).toBeCloseTo(0.9, 2);
  });

  it.each([
    ['in winter, five hours behind and none ahead', Date.UTC(2026, 1, 2, 14, 30), [14.5, 9.5, 14.5]],
    ['in summer, four hours behind and one ahead', Date.UTC(2026, 6, 2, 14, 30), [14.5, 10.5, 15.5]],
    ['between the two changes in March, when only Vermont has moved', Date.UTC(2026, 2, 16, 14, 30), [14.5, 10.5, 14.5]],
  ])('shows UTC, Vermont and Galway %s', (_, now, hours) => {
    const room = new Group();
    const board = new Group();
    // On a wall facing west, with every hand at twelve as in the model
    board.rotation.y = -Math.PI / 2;
    const hands = ['hour', 'minute'].flatMap((kind) =>
      [1, 2, 3].map((n) => {
        const hand = new Mesh(new PlaneGeometry(0.02, 1).translate(0, 0.4, 0));
        hand.name = `${kind}-${n}`;
        board.add(hand);

        return hand;
      })
    );
    board.updateMatrixWorld(true);
    const clock = new WallClock();
    for (const hand of hands) clock.add(hand, room);
    clock.set(now);
    room.updateMatrixWorld(true);
    // Clockwise from twelve as seen from the west: the right of the face is the south, which is +z
    const shown = hands.map((hand) => {
      const tip = new Vector3(0, 0.9, 0).applyMatrix4(hand.matrixWorld);

      return ((Math.atan2(tip.z, tip.y) / (2 * Math.PI) + 1) % 1) * 12;
    });
    hours.forEach((h, i) => expect(shown[i]).toBeCloseTo(h % 12, 3));
    for (const at of shown.slice(3)) expect(at).toBeCloseTo(6, 3);
  });
});

describe('what the screens show', () => {
  it('keeps a narrow carrier when it thins a trace', () => {
    const data = new Float32Array(824).fill(-95.04);
    data[401] = -52.26;
    const trace = thinTrace(data);
    expect(trace).toHaveLength(206);
    expect(Math.max(...trace)).toBe(-52.3);
    expect(trace.filter((v) => v === -95)).toHaveLength(205);
    expect(thinTrace(null)).toEqual([]);
  });

  it('leaves the bench analyzer alone at a station without one', () => {
    const board: StationBoard = { station: 'VT-01', name: 'Vermont', cards: [], alarms: [], log: [], passes: [], spectrum: null, waterfall: [] };
    expect(boardStates(board)['wall-display']).toEqual({ board });
    expect(boardStates(board)['spectrum-analyzer']).toBeUndefined();
  });

  it('sees changes inside of what the game sends', () => {
    expect(isSame({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(isSame({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(isSame(null, {})).toBe(false);
  });
});
