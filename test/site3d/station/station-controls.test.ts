import { cctvSiteFor } from '@app/cctv/cctv-sites';
import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { SPOTS } from '@app/cctv/indoor/spots';
import { Walk } from '@app/cctv/indoor/walk';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { missionItemBridge } from '@app/pages/mission-control/tabs/field-kit';
import { DOCK_PX, LINE_PX, questionBand, SHORT_PX } from '@app/site3d/station/band';
import { controlsIn, nextIndex } from '@app/site3d/station/focus-move';
import { PadReader, type PadState } from '@app/site3d/station/pad';
import { type RoomInput } from '@app/site3d/station/room-input';
import { StationRoom } from '@app/site3d/station/station-room';
import { CLOSE_SPOTS } from '@app/site3d/station/tags';
import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scene = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@app/cctv/scene/cctv-scene', () => ({ CctvScene: scene }));
vi.mock('@app/cctv/picture-quality', async (original) => ({ ...(await original<object>()), needHardware3d: () => undefined }));
vi.mock('@app/game-menu/display-preferences', async (original) => ({ ...(await original<object>()), prefersReducedMotion: () => true }));

const site = cctvSiteFor('VT-01', 0, ANTENNA_CONFIGS.C_BAND_9M_VORTEK)!;
const reading = { azimuth: 153, elevation: 35, polarization: 0, isPowered: true, clockMs: 0, runMs: 0, events: [], windMps: 0, iceDb: 0 };
const pad = (buttons: number[] = [], axes: number[] = [0, 0, 0, 0]): PadState => ({ axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i) })) });
const A = 0;
const B = 1;
const X = 2;
const Y = 3;
const RB = 5;
const DOWN = 13;

describe('a question lies clear of the unit', () => {
  afterEach(() => useRoomsOf('vermont/indoor/'));

  // The last four are 125% and 150% of browser zoom on the two smaller screens
  describe.each([
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [1093, 614],
    [1024, 576],
    [911, 512],
    [853, 480],
  ])('at %i x %i', (width, height) => {
    it.each(['vermont/indoor/', 'galway/indoor/'])('at every unit of %s', (rooms) => {
      useRoomsOf(rooms);
      for (const spot of SPOTS.filter(({ id }) => CLOSE_SPOTS.includes(id))) {
        const walk = new Walk();
        walk.go(spot.id, true);
        const camera = new PerspectiveCamera(50, width / (height - DOCK_PX), 0.05, 100);
        walk.apply(camera);
        const half = spot.id === 'acu' ? 0.044 : 0.022;
        const bottom = ((1 - new Vector3(spot.look[0], spot.look[1] - half, spot.look[2]).project(camera).y) / 2) * (height - DOCK_PX);
        const band = questionBand(spot, height);
        expect(height - band.bottom - band.height, spot.id).toBeGreaterThanOrEqual(Math.floor(bottom));
        // Title bar, and at least two rows of answers
        expect(band.height, spot.id).toBeGreaterThanOrEqual(46 + 2 * 48 + 8);
        expect(band.bottom).toBe(height < SHORT_PX ? LINE_PX : DOCK_PX);
      }
    });
  });
});

describe('a question about the amplifiers', () => {
  it.each([1080, 768, 720, 620])('lies under them in a window %i high, over the buttons', (height) => {
    useRoomsOf('vermont/indoor/');
    const spot = SPOTS.find(({ id }) => id === 'amplifiers')!;
    const camera = new PerspectiveCamera(50, 1.78, 0.05, 100);
    const walk = new Walk();
    walk.go(spot.id, true);
    walk.apply(camera);
    // The lower edge of the front plate, where the breaker and its label are
    const bottom = ((1 - new Vector3(spot.look[0], spot.look[1] - 0.2, spot.look[2]).project(camera).y) / 2) * (height - DOCK_PX);
    const band = questionBand(spot, height);
    expect(height - band.bottom - band.height).toBeGreaterThanOrEqual(Math.floor(bottom));
    expect(band.height).toBeGreaterThanOrEqual(46 + 2 * 48 + 8);
    expect(band).toMatchObject({ bottom: LINE_PX, isUnder: true });
  });
});

describe('the focus moves to the nearest control', () => {
  const box = (left: number, top: number, width = 100, height = 44): { left: number; right: number; top: number; bottom: number } => ({
    left,
    right: left + width,
    top,
    bottom: top + height,
  });
  // Two rows of a dock, and an answer over them
  const boxes = [box(0, 100), box(110, 100), box(220, 100), box(60, 150), box(170, 150), box(0, 0, 320, 60)];

  it('sideways in its own row, and stops at the ends', () => {
    expect(nextIndex(boxes[0], boxes, 'right')).toBe(1);
    expect(nextIndex(boxes[1], boxes, 'left')).toBe(0);
    expect(nextIndex(boxes[2], boxes, 'right')).toBe(-1);
    expect(nextIndex(boxes[3], boxes, 'right')).toBe(4);
  });

  it('up and down between the rows', () => {
    expect(nextIndex(boxes[2], boxes, 'down')).toBe(4);
    expect(nextIndex(boxes[4], boxes, 'up')).toBe(2);
    expect(nextIndex(boxes[1], boxes, 'up')).toBe(5);
    expect(nextIndex(boxes[5], boxes, 'down')).toBeGreaterThanOrEqual(0);
    expect(nextIndex(boxes[4], boxes, 'down')).toBe(-1);
  });
});

describe('the gamepad', () => {
  it('acts once on a press, repeats only directions, and ignores what was down before', () => {
    const reader = new PadReader();
    expect(reader.read(pad([A]), 0).actions).toEqual([]);
    expect(reader.read(pad([A]), 5000).actions).toEqual([]);
    expect(reader.read(pad(), 5016).actions).toEqual([]);
    expect(reader.read(pad([A]), 5032).actions).toEqual(['choose']);
    expect(reader.read(pad([A, DOWN]), 5048).actions).toEqual(['down']);
    expect(reader.read(pad([A, DOWN]), 5200).actions).toEqual([]);
    expect(reader.read(pad([A, DOWN]), 5500).actions).toEqual(['down']);
    expect(reader.read(pad([A, DOWN]), 5516).actions).toEqual([]);
  });

  it('reads the left stick as directions and lets a resting stick be', () => {
    const reader = new PadReader();
    reader.read(pad(), 0);
    expect(reader.read(pad([], [0.1, -0.1, 0.1, 0.05]), 16)).toEqual({ actions: [], look: { x: 0, y: 0 } });
    expect(reader.read(pad([], [-0.9, 0.2, 0, 0]), 32).actions).toEqual(['left']);
    expect(reader.read(pad([], [0, 0, 1, 0]), 48).look.x).toBe(1);
  });
});

describe('one set of controls for every device', () => {
  const cables = [
    { id: 'a', name: 'Power cord 1', from: 'Strip A', to: 'GPSDO A' },
    { id: 'b', name: 'Power cord 2', from: 'Strip B', to: 'GPSDO B' },
  ];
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
  const showCable = vi.fn();
  const lookClose = vi.fn();
  let room: StationRoom;
  let input: RoomInput;
  let now = 0;
  const poll = (...buttons: number[]): void => {
    now += 1000;
    input.poll(now, pad(buttons));
    input.poll(now + 16, pad());
  };
  const key = (name: string, target: EventTarget = document.activeElement ?? document): boolean =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const spot = (): string | undefined => room.el.dataset.spot;
  const button = (name: string): HTMLButtonElement => [...room.el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
  const askQuestion = (text = 'Which lamp is lit?'): HTMLElement => {
    document.querySelector('#quiz-modal')?.remove();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="quiz-modal"><div class="draggable-box__title-bar"><button id="quiz-modal-close">Close</button></div><div class="draggable-box__content">
        <div id="quiz-question">${text}</div><div id="quiz-options">${['One', 'Two'].map((t) => `<button class="quiz-option-btn">${t}</button>`).join('')}</div><div id="quiz-feedback"></div></div></div>`
    );
    input.sync();
    return document.querySelector('#quiz-modal')!;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    document.body.innerHTML = '<div id="app"></div>';
    picture.enter.mockResolvedValue({ walk: new Walk(), lookClose, cableList: () => cables, showCable, leaveCable: vi.fn() });
    scene.create.mockResolvedValue(picture);
    room = new StationRoom(document.querySelector('#app')!, site, () => reading);
    document.querySelector('#app')?.append(room.standButton);
    input = (room as unknown as { input_: RoomInput }).input_;
    now = 0;
    input.poll(0, pad());
    await room.standUp(true);
  });

  afterEach(() => {
    room.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is in reading order for the Tab key, with a name on every control', () => {
    room.goTo('gpsdo');
    const names = controlsIn(room.el).map((el) => el.getAttribute('aria-label') ?? el.closest('label')?.querySelector('span')?.textContent ?? el.textContent?.trim());
    expect(names.every(Boolean)).toBe(true);
    const order = ['All places', 'Sit down at the computer', 'Rack 1', 'GPSDO A', 'Antenna control unit', 'Step back', 'Read a cable'].map((name) => names.indexOf(name));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('goes to a unit and back one step at a time with the gamepad', () => {
    room.goTo('racks');
    button('GPSDO A').focus();
    poll(A);
    expect(spot()).toBe('gpsdo');
    expect(lookClose).toHaveBeenLastCalledWith(true);
    poll(B);
    expect(spot()).toBe('racks');
    expect(lookClose).toHaveBeenLastCalledWith(false);
    poll(B);
    expect(spot()).toBe('operations');
    poll(B);
    expect(spot()).toBe('operations');
    poll(RB);
    expect(spot()).toBe('window');
  });

  it('goes back one step at a time with Escape as well', () => {
    room.goTo('acu');
    expect(key('Escape', document)).toBe(false);
    expect(spot()).toBe('racks');
  });

  it('never loses the focus when the focused button goes away', () => {
    room.goTo('gpsdo');
    button('Step back').focus();
    room.goTo('operations');
    expect(room.el.contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement).hidden).toBe(false);
  });

  it('reads a cable with the gamepad and puts it down', () => {
    const list = room.el.querySelector('select')!;
    list.focus();
    poll(A);
    poll(DOWN);
    expect(showCable).toHaveBeenLastCalledWith('a');
    poll(DOWN);
    expect(showCable).toHaveBeenLastCalledWith('b');
    poll(A);
    poll(B);
    expect(list.value).toBe('');
    expect(document.activeElement).toBe(list);
    expect(spot()).toBe('operations');
  });

  it('sits down with the gamepad, and stands up again', async () => {
    poll(Y);
    await vi.waitFor(() => expect(room.seat).toBe('seated'));
    poll(Y);
    await vi.waitFor(() => expect(room.seat).toBe('standing'));
  });

  it('says how in the signs of the device in hand', () => {
    const hints = room.el.querySelector('.station-room-hints')!;
    expect(hints.textContent).toContain('Esc');
    poll(DOWN);
    expect(hints.textContent).toContain('LB RB');
    document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    expect(hints.textContent).toContain('Tap');
  });

  it('opens a paper, gives it the focus, and takes the focus back', () => {
    vi.spyOn(missionItemBridge, 'available').mockReturnValue(true);
    vi.spyOn(missionItemBridge, 'open').mockImplementation(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id="draggable-html-box-mission-brief"><button class="draggable-box__close-btn">Close</button></div>');
      document.querySelector('#draggable-html-box-mission-brief button')?.addEventListener('click', () => document.querySelector('#draggable-html-box-mission-brief')?.remove());
    });
    (room as unknown as { syncReadouts_: () => void }).syncReadouts_();
    button('Mission brief').focus();
    poll(A);
    expect(document.activeElement?.id).toBe('draggable-html-box-mission-brief');
    poll(B);
    expect(document.querySelector('#draggable-html-box-mission-brief')).toBeNull();
    expect(document.activeElement).toBe(button('Mission brief'));
    expect(spot()).toBe('operations');
  });

  describe('with a question', () => {
    it('gives the focus to the box and not to an answer', () => {
      const box = askQuestion();
      expect(document.activeElement).toBe(box);
      expect(box.getAttribute('role')).toBe('dialog');
      expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe('Which lamp is lit?');
    });

    it('folds to one line and opens again with its answers as they were', () => {
      const box = askQuestion();
      const answers = [...box.querySelectorAll('.quiz-option-btn')];
      const fold = box.querySelector<HTMLButtonElement>('.quiz-fold')!;
      fold.click();
      expect(box.classList.contains('is-folded')).toBe(true);
      expect(fold.getAttribute('aria-expanded')).toBe('false');
      expect(fold.textContent).toContain('Which lamp is lit?');
      fold.click();
      expect(box.classList.contains('is-folded')).toBe(false);
      expect([...box.querySelectorAll('.quiz-option-btn')]).toEqual(answers);
    });

    it('answers with the gamepad, and B folds it before it steps back', () => {
      room.goTo('gpsdo');
      const box = askQuestion();
      const chosen = vi.fn();
      box.querySelector('.quiz-option-btn')?.addEventListener('click', chosen);
      poll(DOWN);
      expect(document.activeElement?.textContent).toBe('One');
      poll(A);
      expect(chosen).toHaveBeenCalledOnce();
      poll(B);
      expect(box.classList.contains('is-folded')).toBe(true);
      expect(spot()).toBe('gpsdo');
      poll(X);
      expect(box.classList.contains('is-folded')).toBe(false);
      poll(X);
      poll(B);
      expect(spot()).toBe('racks');
    });

    it('answers with the arrows, folds with Escape, and opens with F', () => {
      const box = askQuestion();
      key('ArrowDown');
      expect(document.activeElement?.textContent).toBe('One');
      expect(spot()).toBe('operations');
      expect(key('Escape')).toBe(false);
      expect(box.classList.contains('is-folded')).toBe(true);
      expect(room.el.contains(document.activeElement)).toBe(true);
      key('f');
      expect(box.classList.contains('is-folded')).toBe(false);
    });

    it('pages through long answers and returns arrows to the room after folding or closing', () => {
      room.goTo('racks');
      const box = askQuestion();
      const content = box.querySelector<HTMLElement>('.draggable-box__content')!;
      Object.defineProperty(content, 'clientHeight', { value: 200 });
      expect(key('PageDown')).toBe(false);
      expect(content.scrollTop).toBe(180);
      expect(key('PageUp')).toBe(false);
      expect(content.scrollTop).toBe(0);
      expect(key('ArrowRight')).toBe(false);
      expect(spot()).toBe('racks');
      const fold = box.querySelector<HTMLButtonElement>('.quiz-fold')!;
      fold.focus();
      fold.click();
      key('ArrowRight');
      expect(spot()).toBe('racks-2');
      box.style.display = 'none';
      input.sync();
      key('ArrowLeft');
      expect(spot()).toBe('racks');
    });

    it('gets a closed question back with X and with F', () => {
      document.body.insertAdjacentHTML('beforeend', '<div class="pending-quiz-indicator show"><button>Open Quiz</button></div>');
      const opened = vi.fn();
      document.querySelector('.pending-quiz-indicator button')?.addEventListener('click', opened);
      poll(X);
      key('f', document);
      expect(opened).toHaveBeenCalledTimes(2);
    });

    it('is moved by its title, and goes back for the next question and at another unit', () => {
      const box = askQuestion();
      const title = box.querySelector('.draggable-box__title-bar')!;
      const at = (): string[] => ['--moved-x', '--moved-y'].map((name) => box.style.getPropertyValue(name));
      const rect = (el: Element, left: number, top: number, width: number, height: number): unknown =>
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));
      rect(room.el, 0, 0, 1280, 720);
      rect(box, 20, 480, 1240, 200);
      const point = (type: string, target: Element, clientX: number, clientY: number): boolean =>
        target.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, clientY, bubbles: true, cancelable: true }));
      const drag = (from: Element): void => {
        point('pointerdown', from, 100, 500);
        point('pointermove', document.body, 110, 200);
        point('pointerup', document.body, 110, 200);
        point('pointermove', document.body, 400, 400);
      };
      drag(box.querySelector('#quiz-modal-close')!);
      expect(at()).toEqual(['', '']);
      drag(title);
      expect(at()).toEqual(['10px', '-300px']);
      box.querySelector('#quiz-question')!.textContent = 'And now?';
      input.sync();
      expect(at()).toEqual(['', '']);

      drag(title);
      point('pointerdown', title, 100, 500);
      point('pointermove', document.body, 100, -900);
      expect(at(), 'stays in the room').toEqual(['10px', '-780px']);
      point('pointerup', document.body, 100, -900);
      room.goTo('gpsdo');
      input.sync();
      expect(at()).toEqual(['', '']);
    });

    it('opens again for the next question, and cannot be folded once it is answered', () => {
      const box = askQuestion();
      input.question.fold(true);
      box.querySelector('#quiz-question')!.textContent = 'And now?';
      input.sync();
      expect(box.classList.contains('is-folded')).toBe(false);
      document.body.insertAdjacentHTML('beforeend', '<div class="quiz-modal-overlay"></div>');
      input.question.fold(true);
      expect(box.classList.contains('is-folded')).toBe(false);
    });
  });
});
