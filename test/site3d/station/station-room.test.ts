import { cctvSiteFor } from '@app/cctv/cctv-sites';
import { facing, Walk } from '@app/cctv/indoor/walk';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { setFaults } from '@app/site3d/faults/fault-state';
import { SITES } from '@app/site3d/sites';
import { RoomDot } from '@app/site3d/station/room-dot';
import { RoomInput } from '@app/site3d/station/room-input';
import { RoomLog } from '@app/site3d/station/room-log';
import { StationRoom } from '@app/site3d/station/station-room';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scene = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@app/cctv/scene/cctv-scene', () => ({ CctvScene: scene }));
vi.mock('@app/cctv/picture-quality', async (original) => ({ ...(await original<object>()), needHardware3d: () => undefined }));
vi.mock('@app/game-menu/display-preferences', async (original) => ({ ...(await original<object>()), prefersReducedMotion: () => true }));

const site = cctvSiteFor('VT-01', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK)!;
const reading = { azimuth: 153, elevation: 35, polarization: 0, isPowered: true, clockMs: 0, runMs: 0, events: [], windMps: 0, iceDb: 0 };

describe('StationRoom', () => {
  const picture = {
    setEffects: vi.fn(),
    getReady: async () => undefined,
    enter: vi.fn(),
    setRooms: vi.fn(),
    setConditions: vi.fn(),
    setPose: vi.fn(),
    draw: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
  };
  let room: StationRoom;
  let computer: HTMLElement;
  const press = (key: string): boolean => document.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    document.body.innerHTML = '<div id="app"><div class="app-shell-main"><input id="gain" value="3"></div></div>';
    computer = document.querySelector('.app-shell-main')!;
    picture.enter.mockResolvedValue({ walk: new Walk(), lookClose: vi.fn() });
    scene.create.mockResolvedValue(picture);
    room = new StationRoom(document.querySelector('#app')!, site, () => reading);
    document.querySelector('#app')?.append(room.standButton);
  });

  afterEach(() => {
    room.dispose();
    vi.unstubAllGlobals();
  });

  it('loads nothing until the player stands up', () => {
    expect(scene.create).not.toHaveBeenCalled();
    expect(room.el.inert).toBe(true);
    expect(computer.inert).toBeFalsy();
  });

  it('tells the page on its body where the player is, and takes that back when it goes', async () => {
    const { body } = document;
    await room.standUp(true);
    expect(body.matches(".in-rooms[data-room-seat='standing']")).toBe(true);
    room.dispose();
    expect(body.matches('.in-rooms, .is-room-close, [data-room-seat]')).toBe(false);
  });

  it('is not standing, and takes no keys, while the loading screen holds the keyboard', async () => {
    room.hold();
    await room.standUp(true);
    expect(room.el.dataset.seat).toBe('arriving');
    expect(room.el.inert).toBe(true);
    press('ArrowRight');
    expect(room.el.dataset.spot).toBe('operations');
    room.release();
    expect(room.el.dataset.seat).toBe('standing');
    expect(room.el.inert).toBe(false);
    expect(document.activeElement).toBe(room.el);
    press('ArrowUp');
    expect(room.el.dataset.spot).toBe('workstation');
  });

  it('tells the lamps of the unit whose button the keyboard is on', async () => {
    const lampsOf = vi.fn((part: string) => `${part}. Lamps: power green`);
    picture.enter.mockResolvedValue({ walk: new Walk(), lookClose: vi.fn(), lampsOf });
    const asked: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => asked.push(next));
    const frame = (now: number): void => asked.splice(0).forEach((next) => next(now));
    await room.standUp(true);
    room.goTo('racks');
    const name = room.el.querySelector('.station-room-aim-name')!;
    const button = room.el.querySelector<HTMLElement>('[data-spot="gpsdo"]')!;
    button.focus();
    const device = vi.spyOn(RoomInput.prototype, 'device', 'get').mockReturnValue('keys');
    frame(performance.now() + 1e4);
    expect(name.textContent).toBe('gpsdo.A. Lamps: power green');
    expect(button.getAttribute('aria-description') ?? button.ariaDescription).toBe('gpsdo.A. Lamps: power green');
    room.el.querySelector<HTMLElement>('[data-spot="operations"]')!.focus();
    frame(performance.now() + 2e4);
    expect(name.textContent).toBe('');
    device.mockRestore();
  });

  it('leaves the view alone on a walk once the player has turned it, but shows a place picked by name', async () => {
    const walk = new Walk();
    picture.enter.mockResolvedValue({ walk, lookClose: vi.fn() });
    await room.standUp(true);
    const arrive = (): void => {
      for (let i = 0; i < 400 && walk.isWalking; i++) walk.tick(1 / 60);
    };
    press('ArrowUp');
    arrive();
    expect(room.el.dataset.spot).toBe('workstation');
    expect(walk.yaw).toBeCloseTo(facing(walk.spot).yaw, 6);

    const canvas = room.el.querySelector('canvas')!;
    canvas.setPointerCapture = () => undefined;
    const point = (type: string, clientX: number): boolean => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, buttons: 1, clientX }));
    point('pointerdown', 0);
    point('pointermove', 1);
    const { yaw, pitch } = walk;
    expect(yaw).not.toBeCloseTo(facing(walk.spot).yaw, 6);
    press('Escape');
    expect(room.el.dataset.spot).toBe('operations');
    arrive();
    expect([walk.yaw, walk.pitch]).toEqual([yaw, pitch]);

    room.el.querySelector<HTMLButtonElement>('[data-spot="window"]')!.click();
    arrive();
    expect(Math.cos(walk.yaw - facing(walk.spot).yaw)).toBeCloseTo(1, 6);
  });

  it('goes to the place the dot is on with the up arrow, whatever is nearest by angle', async () => {
    await room.standUp(true);
    const aimed = vi.spyOn(RoomDot.prototype, 'aimed', 'get').mockReturnValue({ tag: { to: 'window', text: 'Window', at: [0, 0, 0] } });
    press('ArrowUp');
    aimed.mockRestore();
    expect(room.el.dataset.spot).toBe('window');
  });

  it('opens and closes the papers with their keys, but not while the player types', async () => {
    await room.standUp(true);
    const button = room.el.querySelector<HTMLButtonElement>('[data-item="brief"]')!;
    button.hidden = false;
    const clicked = vi.spyOn(button, 'click').mockImplementation(() => undefined);
    press('b');
    expect(clicked).toHaveBeenCalledOnce();

    const paper = document.createElement('div');
    paper.id = 'draggable-html-box-mission-brief';
    paper.innerHTML = '<button class="draggable-box__close-btn"></button><input>';
    document.body.append(paper);
    const closed = vi.fn();
    paper.querySelector('button')!.addEventListener('click', closed);
    const pressIn = (el: HTMLElement): void => {
      el.focus();
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }));
    };
    pressIn(paper.querySelector('input')!);
    expect(closed).not.toHaveBeenCalled();
    pressIn(paper.querySelector('button')!);
    expect(closed).toHaveBeenCalledOnce();
    paper.remove();
  });

  it('covers the computer, and gives it back as it was', async () => {
    await expect(room.standUp(true)).resolves.toBe(true);
    expect(room.seat).toBe('standing');
    expect(computer.inert).toBe(true);
    await room.sitDown();
    expect(room.seat).toBe('seated');
    expect(computer.inert).toBe(false);
    expect(picture.resize).toHaveBeenLastCalledWith(2, 2);
    expect(picture.dispose).not.toHaveBeenCalled();
    await room.standUp();
    expect(scene.create).toHaveBeenCalledTimes(1);
  });

  it('names the cable that is clicked, until the player looks away', async () => {
    const chooseCable = vi.fn().mockReturnValue({ name: 'Power cord', from: 'Power strip B, Outlet 1', to: 'Spectrum analyzer, AC power inlet' });
    const leaveCable = vi.fn();
    picture.enter.mockResolvedValue({ walk: new Walk(), lookClose: vi.fn(), chooseCable, leaveCable });
    await room.standUp(true);
    const canvas = room.el.querySelector('canvas')!;
    const name = room.el.querySelector<HTMLElement>('.station-room-cable')!;
    expect(name.hidden).toBe(true);
    canvas.dispatchEvent(new MouseEvent('click'));
    expect(name.hidden).toBe(false);
    expect([...name.children].map((e) => e.textContent)).toEqual(['Power cord', 'Power strip B, Outlet 1', 'Spectrum analyzer, AC power inlet']);
    expect(room.el.querySelector('.station-room-note')?.textContent).toBe('Power cord from Power strip B, Outlet 1 to Spectrum analyzer, AC power inlet');

    room.goTo('racks');
    expect(name.hidden).toBe(true);
    expect(leaveCable).toHaveBeenCalledTimes(1);
    chooseCable.mockReturnValue(undefined);
    canvas.dispatchEvent(new MouseEvent('click'));
    expect(name.hidden).toBe(true);
  });

  it('reads a cable chosen with the keyboard, in the same words as a click', async () => {
    const cable = { name: 'Power cord', from: 'Power strip B, Outlet 1', to: 'Spectrum analyzer, AC power inlet' };
    const showCable = vi.fn();
    const leaveCable = vi.fn();
    picture.enter.mockResolvedValue({ walk: new Walk(), lookClose: vi.fn(), cableList: () => [{ id: 'c1', ...cable }], showCable, leaveCable });
    await room.standUp(true);
    const list = room.el.querySelector<HTMLSelectElement>('.station-room-cables select')!;
    expect([...list.options].map((o) => o.text)).toEqual(['None', 'Power cord: Power strip B, Outlet 1 to Spectrum analyzer, AC power inlet']);
    list.value = 'c1';
    list.dispatchEvent(new Event('change'));
    expect(showCable).toHaveBeenCalledWith('c1');
    const name = room.el.querySelector<HTMLElement>('.station-room-cable')!;
    expect([...name.children].map((e) => e.textContent)).toEqual([cable.name, cable.from, cable.to]);
    expect(room.el.querySelector('.station-room-note')?.textContent).toBe('Power cord from Power strip B, Outlet 1 to Spectrum analyzer, AC power inlet');
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(room.el.dataset.spot).toBe('operations');
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(name.hidden).toBe(true);
    expect(list.value).toBe('');
    expect(leaveCable).toHaveBeenCalled();
  });

  it('gives a way on when the arrow keys stop at the workstation', async () => {
    await room.standUp(true);
    press('w');
    expect(room.el.dataset.spot).toBe('workstation');
    expect(document.activeElement?.textContent).toBe('Sit down at the computer');
    expect(room.el.querySelector('.station-room-said')?.textContent).toBe('At the workstation. Press Enter to sit down, or Escape to go back.');
    press('Escape');
    expect(room.el.dataset.spot).toBe('operations');
    expect(document.activeElement).toBe(room.el);
  });

  it('stays at the computer when the room cannot be drawn, and can try again', async () => {
    scene.create.mockRejectedValueOnce(new Error('no hardware 3D'));
    await expect(room.standUp(true)).resolves.toBe(false);
    expect(room.seat).toBe('seated');
    expect(room.standButton.disabled).toBe(false);
    await expect(room.standUp()).resolves.toBe(true);
  });

  it('says why there is no room, until the player puts the notice away', async () => {
    scene.create.mockRejectedValueOnce(new Error('the rooms of GW-01 are missing'));
    await room.standUp(true);
    const notice = document.querySelector<HTMLElement>('.station-room-notice')!;
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('the rooms of GW-01 are missing');
    expect(notice.closest('.station-room, .app-shell-main')).toBeNull();
    notice.querySelector('button')?.click();
    expect(document.querySelector('.station-room-notice')).toBeNull();
  });

  it('puts the player back at the computer when the graphics are lost', async () => {
    await room.standUp(true);
    room.el.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost'));
    expect(room.seat).toBe('seated');
    expect(computer.inert).toBe(false);
  });

  it('lets the player stay at the computer while the rooms load, and uses the same load at the next try', async () => {
    vi.useFakeTimers();
    const slow = Promise.withResolvers<{ walk: Walk }>();
    picture.enter.mockReturnValueOnce(slow.promise);
    const first = room.standUp();
    expect(room.standButton.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.standButton.disabled).toBe(false);
    expect(room.standButton.textContent).toBe('Cancel standing up');
    room.standButton.click();
    expect(room.seat).toBe('seated');
    expect(computer.inert).toBeFalsy();
    const second = room.standUp();
    slow.resolve({ walk: new Walk(), lookClose: vi.fn() });
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(true);
    expect(scene.create).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('starts afresh when the load failed after the player gave up', async () => {
    vi.useFakeTimers();
    const slow = Promise.withResolvers<{ walk: Walk }>();
    picture.enter.mockReturnValueOnce(slow.promise);
    const first = room.standUp();
    await vi.advanceTimersByTimeAsync(1000);
    room.standButton.click();
    slow.reject(new Error('gone'));
    await expect(first).resolves.toBe(false);
    vi.useRealTimers();
    await expect(room.standUp()).resolves.toBe(true);
    expect(scene.create).toHaveBeenCalledTimes(2);
  });

  it('gives up after a minute also when the first picture never gets ready', async () => {
    const vendor = vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.'); // jsdom says Apple, and WebKit gets longer
    vi.useFakeTimers();
    const ready = vi.spyOn(picture, 'getReady').mockReturnValueOnce(new Promise(() => undefined));
    const standing = room.standUp();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(standing).resolves.toBe(false);
    expect(room.seat).toBe('seated');
    expect(document.querySelector('.station-room-notice')?.textContent).toContain('loading took too long');
    ready.mockRestore();
    vendor.mockRestore();
    vi.useRealTimers();
  });

  describe('a computer that a fault has taken out', () => {
    const none = new Set<string>();
    const fault = (dark: string[], hasScreen = true) =>
      setFaults({ station: 'VT-01', site: SITES['vt-01'], cut: none, noPicture: none, dark: new Set(dark), hasScreen: () => hasScreen });
    const said = () => room.el.querySelector('.station-room-said')?.textContent;

    beforeEach(() => {
      room.dispose();
      room = new StationRoom(document.querySelector('#app')!, site, () => reading, { stationId: 'VT-01' });
    });
    afterEach(() => setFaults(undefined));

    it.each([
      ['no power', () => fault(['workstation.1'])],
      ['no picture', () => fault([], false)],
    ])('does not let the player sit down: %s', async (words, breakIt) => {
      breakIt();
      await room.standUp(true);
      await room.sitDown();
      expect(room.seat).toBe('standing');
      expect(room.el.dataset.spot).toBe('workstation');
      expect(said()).toContain(`This computer has ${words}`);
      setFaults(undefined);
      await room.sitDown();
      expect(room.seat).toBe('seated');
    });

    it('lets the player stand up when it goes dark, and says the same line', async () => {
      const step = () => EventBus.getInstance().emit(Events.UPDATE, 16 as never);
      step();
      expect(room.seat).toBe('seated');
      fault(['workstation.1']);
      step();
      step();
      await vi.waitFor(() => expect(room.seat).toBe('standing'));
      expect(room.el.dataset.spot).toBe('workstation');
      expect(said()).toBe('This computer has no power. You cannot work here.');
      expect(scene.create).toHaveBeenCalledTimes(1);
    });

    it('asks the player up once when there is no picture of the room', async () => {
      const step = () => EventBus.getInstance().emit(Events.UPDATE, 16 as never);
      scene.create.mockRejectedValue(new Error('no graphics'));
      fault([], false);
      step();
      await vi.waitFor(() => expect(document.querySelector('.station-room-notice')).not.toBeNull());
      expect(room.seat).toBe('seated');
      step();
      expect(room.seat).toBe('seated');
      expect(scene.create).toHaveBeenCalledTimes(1);
    });

    it('minds only the computer of the player', async () => {
      fault(['workstation.2']);
      await room.standUp(true);
      await room.sitDown();
      expect(room.seat).toBe('seated');
    });
  });

  describe('when the graphics are lost while the rooms load, and the player stands up again', () => {
    const rooms = () => ({ walk: new Walk(), lookClose: vi.fn() });
    let first: PromiseWithResolvers<ReturnType<typeof rooms>>;
    let older: Promise<boolean>;
    const loseFirst = async (): Promise<void> => {
      first = Promise.withResolvers();
      picture.enter.mockReturnValueOnce(first.promise);
      older = room.standUp(true);
      await vi.waitFor(() => expect(picture.enter).toHaveBeenCalledTimes(1));
      room.el.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost'));
      expect(room.seat).toBe('seated');
      picture.dispose.mockClear();
    };

    it('keeps the newer room when the older load fails late', async () => {
      await loseFirst();
      await expect(room.standUp(true)).resolves.toBe(true);
      const canvas = room.el.querySelector('canvas');
      first.reject(new Error('disposed'));
      await expect(older).resolves.toBe(false);
      expect(room.seat).toBe('standing');
      expect(picture.dispose).not.toHaveBeenCalled();
      expect(room.el.querySelector('canvas')).toBe(canvas);
    });

    it('waits for the newer load when the older one succeeds late', async () => {
      await loseFirst();
      const second = Promise.withResolvers<ReturnType<typeof rooms>>();
      picture.enter.mockReturnValueOnce(second.promise);
      const newer = room.standUp(true);
      await vi.waitFor(() => expect(picture.enter).toHaveBeenCalledTimes(2));
      first.resolve(rooms());
      await expect(older).resolves.toBe(false);
      expect(room.seat).toBe('opening');
      second.resolve(rooms());
      await expect(newer).resolves.toBe(true);
    });
  });

  it('tells at which unit the player stands, until they walk on, sit down or close the room', async () => {
    await room.standUp(true);
    expect(RoomLog.isAt('gpsdo.A')).toBe(false);
    room.goTo('gpsdo');
    expect(RoomLog.isAt('gpsdo.A')).toBe(true);
    room.goTo('racks');
    expect(RoomLog.isAt('gpsdo.A')).toBe(false);
    room.goTo('acu');
    await room.sitDown();
    expect(RoomLog.isAt('acu')).toBe(false);
    await room.standUp(true);
    room.goTo('redundancy');
    room.dispose();
    expect(RoomLog.isAt('redundancy-controller')).toBe(false);
  });

  it('knows of no place after the page is loaded again', async () => {
    await room.standUp(true);
    room.goTo('gpsdo');
    vi.resetModules();
    const { RoomLog: fresh } = await import('@app/site3d/station/room-log');
    expect(fresh.isAt('gpsdo.A')).toBe(false);
  });

  it('has a button for every close spot, and for the buttons of the unit in front of the player', async () => {
    const controls = { isOn: vi.fn().mockReturnValue(true), press: vi.fn().mockReturnValue('Leave this as it is.') };
    room.dispose();
    room = new StationRoom(document.querySelector('#app')!, site, () => reading, { controls, stationId: 'VT-01' });
    await room.standUp(true);
    const button = (selector: string): HTMLButtonElement => room.el.querySelector<HTMLButtonElement>(selector)!;
    for (const id of ['gpsdo', 'tx-modem', 'acu', 'redundancy', 'amplifiers']) expect(button(`[data-spot="${id}"]`)).not.toBeNull();
    expect(button('[data-control="hpa-local"]').hidden).toBe(true);
    button('[data-spot="redundancy"]').click();
    expect(button('[data-control="hpa-local"]').hidden).toBe(false);
    expect(button('[data-control="acu-power"]').hidden).toBe(true);
    button('[data-control="hpa-local"]').click();
    expect(controls.press).toHaveBeenCalledWith('hpa-local');
    expect(room.el.querySelector('.station-room-said')?.textContent).toBe('Leave this as it is.');
    const back = button('.station-room-back');
    expect(back.hidden).toBe(false);
    back.click();
    expect(room.el.dataset.spot).toBe('racks');
    expect(back.hidden).toBe(true);
  });

  it('is still there in words when a mission needs it and there is no picture', async () => {
    room.dispose();
    const gpsdo = { isPowered: true, isLocked: true, gnssSignalPresent: true, isInHoldover: false };
    room = new StationRoom(document.querySelector('#app')!, site, () => ({ ...reading, clockMs: 8 * 3_600_000, rooms: () => ({ 'gpsdo.A': gpsdo }) }), { isNeeded: true });
    scene.create.mockRejectedValueOnce(new Error('no hardware 3D'));
    await expect(room.standUp(true)).resolves.toBe(true);
    expect(room.el.classList.contains('is-flat')).toBe(true);
    room.goTo('gpsdo');
    expect(RoomLog.isAt('gpsdo.A')).toBe(true);
    expect(room.el.querySelector('.station-room-readout')?.textContent).toContain('Clock 08:00:00');
  });

  it('leads back with Escape, which then goes to the game menu', async () => {
    await room.standUp(true);
    room.goTo('racks');
    expect(press('Escape')).toBe(false);
    expect(room.el.dataset.spot).toBe('operations');
    expect(press('Escape')).toBe(true);
  });

  it('leaves the keys to a window that lies over it', async () => {
    await room.standUp(true);
    document.body.insertAdjacentHTML('beforeend', '<div class="dialog-overlay"></div>');
    expect(press('ArrowRight')).toBe(true);
    expect(room.el.dataset.spot).toBe('operations');
  });
});
