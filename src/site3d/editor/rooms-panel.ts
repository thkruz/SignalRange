/**
 * @file rooms-panel - The parts of the editor's panel for camera spots and for the size of the rooms
 * @description Builds the fields and says what they change. The edits themselves are in layout/spots and layout/room-shape.
 */
import type { Edit } from '../layout/edit';
import { lampCount, lampLimit } from '../layout/lamps';
import { addLamp, moveLamp, moveWall, type Openings, type RoomPart, type RoomSide, removeLamp, setOpenings } from '../layout/room-shape';
import type { PartKey, PartsCatalog, SiteLayout, Vec3 } from '../layout/site-layout';
import { addSpot, changeSpot, removeSpot, renameSpotId } from '../layout/spots';
import { button, el, numberField, section } from './dom';

/** What the panel needs of the editor */
export interface PanelHost {
  layout(): SiteLayout;
  edit(done: Edit, message: string): void;
  /** Where the editor looks from and at now */
  view(): { readonly eye: Vec3; readonly look: Vec3 };
  goTo(spot: string): void;
  chosenPart(): PartKey | undefined;
  /** Why a spot must stay as it is, if it must */
  use(spot: string): string | undefined;
  redraw(): void;
}

const SIDES: readonly (readonly [RoomSide, string])[] = [
  ['west', 'west wall x'],
  ['east', 'east wall x'],
  ['north', 'north wall z'],
  ['south', 'south wall z'],
  ['height', 'ceiling height'],
];
const ROOMS: readonly (readonly [RoomPart, string])[] = [
  ['equipment', 'Equipment room'],
  ['ops', 'Operations room'],
];

export class RoomsPanel {
  private spot_: string | undefined;
  private areSpotsOpen_ = false;
  private areRoomsOpen_ = false;

  constructor(
    private readonly host_: PanelHost,
    private readonly catalog_: () => PartsCatalog
  ) {}

  spots(): HTMLElement {
    const { spots } = this.host_.layout();
    if (!spots.some((s) => s.id === this.spot_)) {
      this.spot_ = undefined;
    }
    const list = spots.map((s) => {
      const isChosen = s.id === this.spot_;
      const line = button(s.name, () => this.choose_(isChosen ? undefined : s.id), { ariaPressed: String(isChosen), title: `See the room from ${s.name}` });

      return el('li', {}, line, ...(isChosen ? [this.spotFields_(s.id)] : []));
    });
    const name = el('input', { type: 'text', name: 'new-spot', placeholder: 'Name', ariaLabel: 'Name of the new camera spot' });
    const part = this.host_.chosenPart();
    const goesWith = el('input', { type: 'checkbox', name: 'goes-with', checked: part !== undefined });
    const add = (): void => {
      const done = addSpot(this.host_.layout(), this.catalog_(), { name: name.value, ...this.host_.view(), ...(part !== undefined && goesWith.checked ? { part } : {}) });
      if (done.ok) {
        this.spot_ = done.id;
      }
      this.host_.edit(done, `Added the camera spot ${name.value}.`);
    };

    return this.folded_(
      `Camera spots (${spots.length})`,
      this.areSpotsOpen_,
      (isOpen) => {
        this.areSpotsOpen_ = isOpen;
      },
      el('ul', { className: 'level-editor-spot-list' }, ...list),
      el('div', { className: 'level-editor-fields' }, el('label', {}, 'New spot from here', name), button('Add spot', add)),
      ...(part === undefined ? [] : [el('label', { className: 'level-editor-check' }, goesWith, `It moves with ${part}`)]),
      el('small', { textContent: 'Click a spot to see the room from it. Then look around and set the spot to what you see.' })
    );
  }

  rooms(): HTMLElement {
    const { shape } = this.host_.layout();
    if (!shape) {
      return section('Rooms', 'This layout has no walls to change.');
    }
    const edit = (label: string, done: (n: number) => Edit) => (n: number) => this.host_.edit(done(n), `Changed ${label}.`);
    const field = (label: string, value: number, done: (n: number) => Edit): HTMLElement => numberField(label, value, 0.05, edit(label, done));
    const open = (label: string, value: number, key: keyof Openings): HTMLElement => field(label, value, (n) => setOpenings(this.host_.layout(), { [key]: n }));
    const group = (title: string, ...fields: HTMLElement[]): (HTMLHeadingElement | HTMLDivElement)[] => [
      el('h3', { textContent: title }),
      el('div', { className: 'level-editor-fields' }, ...fields),
    ];
    const { window: glass, door, ops } = shape;

    return this.folded_(
      'Rooms',
      this.areRoomsOpen_,
      (isOpen) => {
        this.areRoomsOpen_ = isOpen;
      },
      ...ROOMS.flatMap(([part, title]) =>
        group(title, ...SIDES.map(([side, label]) => field(label, shape[part][side], (n) => moveWall(this.host_.layout(), this.catalog_(), part, side, n))))
      ),
      ...group(
        'Window of the operations room',
        open('left x', glass.left, 'left'),
        open('right x', glass.right, 'right'),
        open('bottom height', glass.sill, 'sill'),
        open('top height', glass.head, 'head')
      ),
      ...group('Doors', open('between rooms z', door.z, 'doorZ'), open('between rooms width', door.width, 'doorWidth'), open('to the yard z', ops.entryZ, 'entryZ')),
      ...group(
        'Ceiling lights',
        ...shape.ceilingX.map((x, i) => field(`equipment ${i + 1} x`, x, (n) => moveLamp(this.host_.layout(), 'equipment', i, n))),
        ...shape.opsLamps.flatMap(([x, z], i) => [
          field(`operations ${i + 1} x`, x, (n) => moveLamp(this.host_.layout(), 'ops', i, n)),
          field(`operations ${i + 1} z`, z, (n) => moveLamp(this.host_.layout(), 'ops', i, x, n)),
        ])
      ),
      ...ROOMS.map(([part, title]) => this.lampButtons_(part, title)),
      el('small', { textContent: 'A light and its fittings in the ceiling move together. Every light needs a shadow picture, so a room has no more than it was made with.' }),
      el('small', { textContent: 'Meters. x goes east, z goes south. The wall between the rooms moves for both rooms.' })
    );
  }

  private lampButtons_(part: RoomPart, title: string): HTMLDivElement {
    const layout = this.host_.layout();
    const { shape } = layout;
    const count = shape ? lampCount(shape, part) : 0;
    const room = title.toLowerCase();

    return el(
      'div',
      { className: 'level-editor-lamps' },
      button(`Add a light: ${room}`, () => this.host_.edit(addLamp(this.host_.layout(), this.catalog_(), part), `Added a ceiling light to the ${room}.`), {
        disabled: !shape || count >= lampLimit(shape, part),
      }),
      ...[...Array(count).keys()].map((i) =>
        button(
          `Remove light ${i + 1}: ${room}`,
          () => this.host_.edit(removeLamp(this.host_.layout(), this.catalog_(), part, i), `Removed ceiling light ${i + 1} of the ${room}.`),
          {
            disabled: count <= 1,
          }
        )
      )
    );
  }

  private choose_(id: string | undefined): void {
    this.spot_ = id;
    if (id !== undefined) {
      this.host_.goTo(id);
    }
    this.host_.redraw();
  }

  private spotFields_(id: string): HTMLDivElement {
    const spot = this.host_.layout().spots.find((s) => s.id === id);
    const why = this.host_.use(id);
    const change = (what: Parameters<typeof changeSpot>[3], message: string): void => this.host_.edit(changeSpot(this.host_.layout(), this.catalog_(), id, what), message);
    const name = el('input', { type: 'text', name: 'spot-name', value: spot?.name ?? '' });
    name.onchange = () => change({ name: name.value }, `Renamed ${id}.`);
    const key = el('input', { type: 'text', name: 'spot-id', value: id, disabled: why !== undefined });
    key.onchange = () => {
      const done = renameSpotId(this.host_.layout(), id, key.value, this.host_.use(id));
      if (done.ok) {
        this.spot_ = key.value;
      }
      this.host_.edit(done, `The id of ${id} is now ${key.value}.`);
    };

    return el(
      'div',
      { className: 'level-editor-spot' },
      el('div', { className: 'level-editor-fields' }, el('label', {}, 'name', name), el('label', {}, 'id', key)),
      button('Preview', () => this.host_.goTo(id)),
      button('Set to this view', () => change(this.host_.view(), `${id} now has this view.`)),
      button('Stand here', () => change({ eye: this.host_.view().eye }, `Moved ${id}. It looks at the same place.`)),
      button('Aim here', () => change({ look: this.host_.view().look }, `Aimed ${id}. It stands at the same place.`)),
      button('Delete spot', () => this.host_.edit(removeSpot(this.host_.layout(), id, this.host_.use(id)), `Deleted the camera spot ${id}.`), { disabled: why !== undefined }),
      ...(spot?.part === undefined ? [] : [el('small', { textContent: `Moves with ${spot.part}.` })]),
      ...(why === undefined ? [] : [el('small', { className: 'level-editor-locked', textContent: `${why}.` })])
    );
  }

  private folded_(title: string, isOpen: boolean, remember: (isOpen: boolean) => void, ...children: Node[]): HTMLElement {
    const fold = el('details', { open: isOpen }, el('summary', { textContent: title }), ...children);
    fold.ontoggle = () => remember(fold.open);

    return el('section', { ariaLabel: title }, fold);
  }
}
