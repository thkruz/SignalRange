/**
 * @file editor - The level editor on screen: the pointer, the keys and the panel
 * @description For developers only. `EditSession` decides what an edit does, `EditorRoom` draws it.
 */

import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { SITES } from '@app/site3d/sites';
import { getAssetUrl } from '@app/utils/asset-url';
import { Matrix4, Plane, Vector3 } from 'three';
import catalogFile from '../catalog/parts-catalog.json';
import { addItem, addUnit, freeSlots, moveItem, removeItem, removeUnit, replaceItem, replaceUnit } from '../layout/edit';
import { NO_TURN } from '../layout/pose';
import type { Problem } from '../layout/problems';
import { routePath } from '../layout/routes';
import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import { findPart, RACK_UNIT, roomToStation, splitRef } from '../layout/transform';
import { validate } from '../layout/validate';
import './editor.css';
import { orderFindings, touchedBy } from './problem-order';
import { EditorRoom } from './room';
import { download, loadFromRepo, saveToRepo } from './save';
import { addCable, type Drop, dropUnit, EditSession, nudgeItem, readLayout, removeCable, staleLight } from './session';
import { checkLayout, type StationProblem } from './station-plan/check-layout';
import { partName, problemText } from './words';

const catalog = catalogFile as unknown as PartsCatalog;
/** Shells, rack frames and drawn cables are not things to add */
const NOT_ADDED = new Set(['room', 'ops-room', 'rack', 'rack-wide', 'rack-cables', 'ops-cables']);
const CLICK_PX = 4;
const PORT_PX = 12;
/** The station check waits this long after an edit, so that a held key does not run it at every step */
const CHECK_PAUSE_MS = 120;
const PORT_VIEW_M = 0.6;
const SEVERITY = { error: 'Error', warning: 'Warning', info: 'Note' } as const;

interface Entry {
  readonly text: string;
  readonly at?: Vec3;
  /** The way out of a connector, which is the side to see it from */
  readonly out?: Vec3;
  readonly cable?: string;
  readonly part?: PartKey;
}

interface ViewDrag {
  readonly kind: 'turn' | 'shift';
}
interface UnitDrag {
  readonly kind: 'unit';
  readonly part: PartKey;
  readonly grab: number;
  readonly from: SiteLayout;
  drop?: Drop;
  key: string;
  isMoving?: boolean;
}
interface ItemDrag {
  readonly kind: 'item';
  readonly part: PartKey;
  readonly from: SiteLayout;
  readonly start: Vector3;
  readonly isUp: boolean;
  next?: SiteLayout;
  isMoving?: boolean;
}
type Drag = ViewDrag | UnitDrag | ItemDrag;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);

  return node;
};
const button = (text: string, onclick: () => void, more: Partial<HTMLButtonElement> = {}): HTMLButtonElement =>
  el('button', { type: 'button', textContent: text, onclick, ...more });

/** After the next picture is painted */
const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

export class LevelEditor {
  private readonly root_ = el('div', { className: 'level-editor' });
  private readonly canvas_ = el('canvas', { className: 'level-editor-canvas' });
  private readonly bar_ = el('div', { className: 'level-editor-bar' });
  private readonly side_ = el('div', { className: 'level-editor-side' });
  private readonly status_ = el('div', { className: 'level-editor-status' });
  private readonly abort_ = new AbortController();
  private readonly fileInput_ = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  private room_!: EditorRoom;
  private session_!: EditSession;
  private selected_: PartKey | undefined;
  private cable_: string | undefined;
  private isCabling_ = false;
  private firstPort_: PortRef | undefined;
  private areDoorsShown_ = true;
  private addRack_ = '';
  private addModel_ = '';
  private drag_: Drag | undefined;
  private down_ = { x: 0, y: 0, lastX: 0, lastY: 0 };
  private queue_: Promise<unknown> = Promise.resolve();
  private isDirty_ = true;
  private isSaving_ = false;
  private frame_ = 0;
  private isClosed_ = false;
  /** How long the last moves took, ms: the edit, the cables and their meshes */
  readonly moveMs: number[] = [];
  private station_: readonly StationProblem[] = [];
  private areNotesOpen_ = false;
  private areFollowersOpen_ = false;
  /** The layout of `station_`, and both as they were before the last edit */
  private checked_: SiteLayout | undefined;
  private before_: { readonly layout: SiteLayout; readonly station: readonly StationProblem[] } | undefined;
  private checkTimer_ = 0;
  private editedAt_ = 0;
  private edits_ = 0;
  /** Of the last edits, ms: to the first list, to the list with all cables laid again, and the longer of the two checks alone */
  readonly checkMs: { readonly first: number; readonly laid: number; readonly check: number }[] = [];
  private firstCheck_ = { at: 0, took: 0 };

  constructor(private readonly site_: string) {
    this.root_.append(this.canvas_, this.bar_, this.side_, this.status_, this.fileInput_);
    document.body.append(this.root_);
  }

  async open(): Promise<void> {
    const site = Object.hasOwn(SITES, this.site_) ? SITES[this.site_] : undefined;
    if (!site) {
      this.say_(`There is no layout for "${this.site_}". There is: ${Object.keys(SITES).join(', ')}.`);
      return;
    }
    this.say_('Loading the rooms and laying the cables ...');
    const [built, choices, text] = await Promise.all([site.layout(), site.choices(), loadFromRepo(this.site_)]);
    const repo = text === undefined ? undefined : readLayout(text, built.station, catalog);
    const layout = repo?.ok ? repo.layout : built;
    useRoomsOf(site.assets);
    this.session_ = new EditSession(this.site_, layout, catalog, window.localStorage);
    this.room_ = await EditorRoom.create(this.canvas_, getAssetUrl(`/${site.assets}`), catalog, choices);
    if (this.isClosed_) {
      this.room_.dispose();
      return;
    }
    const [first] = layout.spots.filter((s) => s.room === 'equipment');
    this.goTo_(first?.id ?? layout.spots[0].id);
    this.resize_();
    await this.refresh_();
    this.listen_();
    if (repo?.ok === false) this.say_(`The repo file was not used: ${repo.why}. This is the layout this copy was built with.`, true);
    else
      this.say_(
        this.session_.isDraftStale ? 'The layout file changed since your last visit, so the kept work was not used.' : 'Drag a part to move it. Drag empty space to look around.'
      );
    this.root_.dataset.ready = 'true';
    const loop = (): void => {
      this.frame_ = requestAnimationFrame(loop);
      if (!this.isDirty_) return;
      this.isDirty_ = false;
      this.room_.draw(0.016);
    };
    loop();
  }

  close(): void {
    this.isClosed_ = true;
    cancelAnimationFrame(this.frame_);
    window.clearTimeout(this.checkTimer_);
    this.abort_.abort();
    this.room_?.dispose();
    this.root_.remove();
  }

  private say_(message: string, isBad = false): void {
    this.status_.textContent = message;
    this.status_.classList.toggle('is-bad', isBad);
  }

  /* Drawing what there is */

  /** False if the room could not be drawn, after saying so */
  private show_(layout: SiteLayout): Promise<boolean> {
    return this.draw_(async () => {
      await this.room_.show(layout, new Set(staleLight(this.session_.file, layout, catalog)));

      return true;
    });
  }

  private draw_(work: () => Promise<boolean>): Promise<boolean> {
    const done = this.queue_.then(work).catch((error: unknown) => {
      this.say_(`The room could not be drawn: ${String(error)}`, true);

      return false;
    });
    this.queue_ = done.then(() => {
      this.isDirty_ = true;
    });

    return done;
  }

  /**
   * Shows the layout with the cables that it touches laid again, then the panel, then the findings. Last, all cables are
   * laid as a fresh load would, in small steps that the next edit or drag drops.
   */
  private async refresh_(): Promise<boolean> {
    this.editedAt_ = performance.now();
    this.edits_++;
    const mine = this.edits_;
    const isOver = (): boolean => mine !== this.edits_ || this.isClosed_;
    window.clearTimeout(this.checkTimer_);
    const { layout } = this.session_;
    if (this.selected_ !== undefined && !findPart(layout, this.selected_)) this.selected_ = undefined;
    if (this.cable_ !== undefined && !layout.cables.some((c) => c.id === this.cable_)) this.cable_ = undefined;
    this.root_.dataset.checked = 'false';
    const isFirst = !this.room_.plan;
    if (!(await this.show_(layout))) return false;
    if (isOver()) return true;
    this.firstCheck_ = { at: 0, took: 0 };
    if (!isFirst) {
      this.mark_();
      this.room_.showSlots([]);
      this.room_.showPorts(this.isCabling_, this.firstPort_);
      this.room_.lightCable(this.cable_);
      this.panel_();
      await nextFrame();
      if (isOver()) return true;
      if (!this.isDragging_) this.firstCheck_ = { took: this.check_(), at: performance.now() - this.editedAt_ };
      await nextFrame();
      if (isOver()) return true;
    }
    let isSettled = false;
    // Not in the queue: a drag need not wait for it
    try {
      isSettled = await this.room_.settle();
    } catch (error) {
      this.say_(`The room could not be drawn: ${String(error)}`, true);

      return false;
    }
    if (!isSettled || isOver()) return true;
    this.isDirty_ = true;
    if (isFirst) {
      this.mark_();
      this.panel_();
    } else {
      this.swap_('problems', this.problems_());
      this.swap_('fill', this.fill_());
    }
    this.checkSoon_();

    return true;
  }

  private get isDragging_(): boolean {
    return this.drag_?.kind === 'unit' || this.drag_?.kind === 'item';
  }

  private swap_(name: string, section: HTMLElement): void {
    this.side_.querySelector(`[data-section="${name}"]`)?.replaceWith(section);
  }

  /** Again with the lengths of the cables as they now lie, at the end of a drag and of a run of edits */
  private checkSoon_(): void {
    window.clearTimeout(this.checkTimer_);
    this.root_.dataset.checked = 'false';
    this.checkTimer_ = window.setTimeout(() => {
      if (this.isClosed_) return;
      if (this.isDragging_) return this.checkSoon_();
      const check = Math.max(this.check_(), this.firstCheck_.took);
      this.checkMs.push({ first: this.firstCheck_.at, laid: performance.now() - this.editedAt_, check });
      if (this.checkMs.length > 200) this.checkMs.shift();
      this.root_.dataset.checked = 'true';
    }, CHECK_PAUSE_MS);
  }

  /** @returns How long the check alone took, ms */
  private check_(): number {
    const started = performance.now();
    const { layout } = this.session_;
    if (this.checked_ && this.checked_ !== layout) this.before_ = { layout: this.checked_, station: this.station_ };
    this.checked_ = layout;
    this.station_ = checkLayout(layout, catalog, new Map(this.room_.plan?.cables.map((c) => [c.id, c.lengthM])));
    const took = performance.now() - started;
    this.swap_('problems', this.problems_());

    return took;
  }

  private mark_(): void {
    const stale = staleLight(this.session_.file, this.room_.layout, catalog);
    this.room_.mark([
      ...stale.filter((p) => p !== this.selected_).map((part) => ({ part, color: 'stale' as const })),
      ...(this.selected_ === undefined ? [] : [{ part: this.selected_, color: 'select' as const }]),
    ]);
    this.isDirty_ = true;
  }

  private apply_(next: SiteLayout, message: string): Promise<boolean> {
    this.session_.apply(next);
    this.say_(message);

    return this.refresh_();
  }

  /* The panel */

  private panel_(): void {
    const { layout } = this.session_;
    const spots = el('select', { className: 'level-editor-spots', ariaLabel: 'Go to' }, el('option', { textContent: 'Go to ...', value: '' }));
    for (const s of layout.spots) spots.append(el('option', { value: s.id, textContent: s.name }));
    spots.onchange = () => this.goTo_(spots.value);
    this.bar_.replaceChildren(
      el('strong', { textContent: `${layout.station} level editor${this.session_.isChanged ? ' (unsaved)' : ''}` }),
      spots,
      button('Undo', () => this.step_('undo'), { disabled: !this.session_.canUndo }),
      button('Redo', () => this.step_('redo'), { disabled: !this.session_.canRedo }),
      button('Cables', () => this.setCabling_(!this.isCabling_), { ariaPressed: String(this.isCabling_) }),
      button(this.areDoorsShown_ ? 'Hide doors' : 'Show doors', () => this.toggleDoors_()),
      button(
        'Revert to file',
        () => {
          this.session_.revert();
          void this.refresh_();
        },
        { disabled: !this.session_.isChanged }
      ),
      button('Open file', () => this.pickFile_()),
      button('Save', () => void this.save_(), { disabled: this.isSaving_ })
    );
    this.side_.replaceChildren(this.selection_(), this.adding_(), this.stale_(), this.problems_(), this.fill_());
  }

  private section_(title: string, ...children: (Node | string)[]): HTMLElement {
    return el('section', { ariaLabel: title }, el('h2', { textContent: title }), ...children);
  }

  private selection_(): HTMLElement {
    const { layout } = this.session_;
    const found = this.selected_ === undefined ? undefined : findPart(layout, this.selected_);
    const cables = layout.cables.filter((c) => (this.cable_ !== undefined ? c.id === this.cable_ : [c.from, c.to].some((end) => splitRef(end).part === this.selected_)));
    const list = el(
      'ul',
      {},
      ...cables.map((c) =>
        el(
          'li',
          {},
          button(`${c.id}: ${c.from} to ${c.to}`, () => this.chooseCable_(c.id)),
          button('Remove cable', () => this.apply_(removeCable(this.session_.layout, c.id), `Removed ${c.id}.`))
        )
      )
    );
    if (!found || this.selected_ === undefined) return this.section_('Selected', cables.length > 0 ? list : 'Nothing. Click a part or a cable.');
    const part = this.selected_;
    const fields = el('div', { className: 'level-editor-fields' });
    const field = (label: string, value: number, step: number, commit: (n: number) => void): void => {
      const input = el('input', { type: 'number', value: String(value), step: String(step), name: label });
      input.onchange = () => commit(input.valueAsNumber);
      fields.append(el('label', {}, label, input));
    };
    let model: string;
    if ('unit' in found) {
      model = found.unit.model;
      const rack = el(
        'select',
        { name: 'rack', ariaLabel: 'Rack' },
        ...layout.racks.map((r) => el('option', { value: r.id, textContent: r.label, selected: r.id === found.rack.id }))
      );
      rack.onchange = () => this.place_(part, rack.value, found.unit.u);
      fields.append(el('label', {}, 'Rack', rack));
      field('U from the bottom', found.unit.u + 1, 1, (n) => this.place_(part, found.rack.id, n - 1));
    } else {
      const { at, rot, on, room } = found.item;
      model = found.item.model;
      for (const [i, axis] of (['x', 'y', 'z'] as const).entries()) {
        field(axis, at[i], 0.01, (n) => this.edit_(moveItem(this.session_.layout, part, { at: at.map((v, k) => (k === i ? n : v)) as unknown as Vec3 }), `Moved ${part}.`));
      }
      field('turn', rot[1], 15, (n) => this.edit_(moveItem(this.session_.layout, part, { rot: [rot[0], n, rot[2]] }), `Turned ${part}.`));
      fields.append(el('small', { textContent: `Measured from ${on ?? `the ${room} room`}` }));
    }
    const replace = el('select', { ariaLabel: 'Replace with' }, el('option', { value: '', textContent: 'Replace with ...' }));
    for (const m of this.addable_('unit' in found)) if (m !== model) replace.append(el('option', { value: m, textContent: `${catalog[m].title} (${m})` }));
    replace.onchange = () => {
      const current = this.session_.layout;
      const done = 'unit' in found ? replaceUnit(current, catalog, part, replace.value) : replaceItem(current, catalog, part, replace.value);
      if (done.ok === false) return this.say_(problemText(done.reason), true);
      if ('part' in done) this.selected_ = done.part as PartKey;
      this.apply_(done.layout, `Replaced ${part}.${done.cables.length > 0 ? ` ${done.cables.length} cables came off.` : ''}`);
    };

    return this.section_(
      'Selected',
      el('p', { textContent: partName(layout, catalog, part) }),
      fields,
      replace,
      button('Delete', () => this.delete_()),
      list
    );
  }

  private addable_(areUnits: boolean): string[] {
    return Object.keys(catalog)
      .filter((m) => this.room_.models.has(m) && !NOT_ADDED.has(m) && (catalog[m].rackUnits !== undefined) === areUnits)
      .sort();
  }

  private adding_(): HTMLElement {
    const model = el('select', { ariaLabel: 'Part to add', name: 'add-model' });
    for (const [label, units] of [
      ['Rack units', true],
      ['Other things', false],
    ] as const) {
      model.append(
        el('optgroup', { label }, ...this.addable_(units).map((m) => el('option', { value: m, textContent: `${catalog[m].title} (${m})`, selected: m === this.addModel_ })))
      );
    }
    const rack = el(
      'select',
      { ariaLabel: 'Rack to add to', name: 'add-rack' },
      ...this.session_.layout.racks.map((r) => el('option', { value: r.id, textContent: r.label, selected: r.id === this.addRack_ }))
    );
    model.onchange = () => {
      this.addModel_ = model.value;
    };
    rack.onchange = () => {
      this.addRack_ = rack.value;
    };

    return this.section_(
      'Add',
      model,
      rack,
      button('Add', () => this.add_(model.value, rack.value)),
      el('small', { textContent: 'A rack unit goes to the lowest free slot of the rack; anything else where you look.' })
    );
  }

  private stale_(): HTMLElement {
    const stale = staleLight(this.session_.file, this.session_.layout, catalog);
    if (stale.length === 0) return this.section_('Light', 'The baked light is up to date.');

    return this.section_(
      'Light',
      el('p', { className: 'level-editor-stale', textContent: 'Out of date: these moved since the light was baked.' }),
      el('ul', {}, ...stale.map((part) => el('li', { textContent: findPart(this.session_.layout, part) ? partName(this.session_.layout, catalog, part) : `${part} (removed)` })))
    );
  }

  private problems_(): HTMLElement {
    const line = (text: string, where: () => Entry, ...before: Node[]): HTMLElement => {
      const go = button('', () => this.goToProblem_(where()));
      go.append(...before, text);

      return el('li', {}, go);
    };
    const own = this.problemList_().map((p) => line(p.text, () => p));
    const show = (p: StationProblem): HTMLElement => {
      const tag = el('span', { className: 'level-editor-severity', textContent: `${SEVERITY[p.severity]}${p.approved === undefined ? '' : ', approved'}` });
      const item = line(p.text, () => ({ text: p.text, ...this.placeOf_(p) }), tag, document.createTextNode(' '));
      item.className = `is-${p.approved === undefined ? p.severity : 'approved'}`;
      item.title = p.approved === undefined ? p.more : `Approved: ${p.approved} ${p.more}`;

      return item;
    };
    const { before_: before, checked_: checked } = this;
    const { causes, followers, others } =
      before && checked ? orderFindings(this.station_, before.station, touchedBy(before.layout, checked)) : { causes: [], followers: [], others: this.station_ };
    const isNote = (p: StationProblem): boolean => p.severity === 'info';
    const follow = followers.filter((p) => !isNote(p)).map(show);
    const isFolded = causes.length > 0 && follow.length > 0;
    const fold = el(
      'details',
      { open: this.areFollowersOpen_ },
      el('summary', { textContent: `Also from this edit (${follow.length})` }),
      el('ul', { className: 'level-editor-problems' })
    );
    if (isFolded) fold.querySelector('ul')?.append(...follow);
    fold.ontoggle = () => {
      this.areFollowersOpen_ = fold.open;
    };
    const open = [...causes.map(show), ...(isFolded ? [el('li', {}, fold)] : follow), ...own, ...others.filter((p) => !isNote(p)).map(show)];
    const count = causes.length + follow.length + own.length + others.filter((p) => !isNote(p)).length;
    const notes = this.station_.filter(isNote).map(show);
    const more = el(
      'details',
      { open: this.areNotesOpen_ },
      el('summary', { textContent: `Notes of the station check (${notes.length})` }),
      el('ul', { className: 'level-editor-problems' }, ...notes)
    );
    more.ontoggle = () => {
      this.areNotesOpen_ = more.open;
    };
    const section = this.section_(`Problems (${count})`, el('ul', { className: 'level-editor-problems' }, ...open), ...(notes.length > 0 ? [more] : []));
    section.dataset.section = 'problems';

    return section;
  }

  /** The place of a finding: its first connector, or the near end of a cable that goes to it when it is outside the rooms */
  private placeOf_({ refs, cables }: StationProblem): Omit<Entry, 'text'> {
    const { layout } = this.session_;
    const { placement } = this.room_;
    const [cable] = cables.filter((id) => layout.cables.some((c) => c.id === id));
    const [first] = refs;
    if (first === undefined) return cable === undefined ? {} : this.where_(cable);
    const here = this.where_(first);
    if (here.at) return { ...here, cable };
    const ends = layout.cables.flatMap((c) => [
      { id: c.id, end: c.from, other: c.to },
      { id: c.id, end: c.to, other: c.from },
    ]);
    const { part } = splitRef(first);
    const near = [...ends.filter((e) => e.end === first), ...ends.filter((e) => splitRef(e.end).part === part)].find((e) => placement.port(e.other));

    const port = near && placement.port(near.other);

    return near ? { at: port?.at, out: port?.out, cable: near.id } : (refs.map((r) => this.where_(r)).find((w) => w.at) ?? { cable });
  }

  private where_(subject: string): Omit<Entry, 'text'> {
    const { layout } = this.session_;
    const { placement } = this.room_;
    const link = layout.cables.find((c) => c.id === subject);
    if (link) return { cable: link.id, at: placement.port(link.from)?.at ?? placement.port(link.to)?.at };
    const port = subject.includes(':') ? placement.port(subject) : undefined;
    const part = splitRef(subject).part;

    return findPart(layout, part) ? { part, at: port?.at ?? placement.place(part, [0, 0, 0]), out: port?.out } : {};
  }

  private problemList_(): Entry[] {
    const checked = validate(this.session_.layout, catalog).map((p: Problem) => ({ text: problemText(p), ...this.where_(p.subject) }));
    const laid = (this.room_.plan?.warnings ?? []).map((w) => ({ text: w.reason.startsWith(w.cable) ? w.reason : `${w.cable}: ${w.reason}`, cable: w.cable, at: w.at }));

    return [...checked, ...laid];
  }

  private fill_(): HTMLElement {
    const rows = Object.entries(this.room_.plan?.fill ?? {})
      .filter(([, percent]) => percent > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id, percent]) => {
        const bar = el('meter', { min: 0, max: 100, high: 60, optimum: 0, value: Math.min(100, percent) });

        return el(
          'li',
          {},
          button(id, () => this.goToRoute_(id)),
          bar,
          el('span', { textContent: `${Math.round(percent)}%` })
        );
      });

    const section = this.section_('Tray and lacing fill', el('ul', { className: 'level-editor-fill' }, ...rows));
    section.dataset.section = 'fill';

    return section;
  }

  /* Going places */

  private goTo_(spotId: string): void {
    const { layout } = this.session_;
    const spot = layout.spots.find((s) => s.id === spotId);
    if (!spot) return;
    const station = (at: Vec3): Vec3 => roomToStation(layout, spot.room, { at, turn: NO_TURN })?.at ?? at;
    this.room_.view.go(station(spot.eye), station(spot.look));
    this.isDirty_ = true;
  }

  private goToProblem_(p: Entry): void {
    if (p.at && p.out) this.room_.view.go(new Vector3(...p.at).addScaledVector(new Vector3(...p.out).normalize(), PORT_VIEW_M).toArray() as unknown as Vec3, p.at);
    else if (p.at) this.room_.view.focus(p.at);
    this.selected_ = p.part;
    this.cable_ = p.cable;
    this.room_.lightCable(p.cable);
    this.mark_();
    this.panel_();
    this.say_(p.text, true);
  }

  private goToRoute_(id: string): void {
    const { layout } = this.session_;
    const route = layout.routes.find((r) => r.id === id);
    const path = route && routePath(layout, catalog, route);
    if (!route || !path || path.ok === false) return;
    // Halfway along it: of the two points either side of the middle
    const [a, b] = [path.path[Math.floor((path.path.length - 1) / 2)], path.path[Math.ceil((path.path.length - 1) / 2)]];
    const middle = a.map((n, i) => (n + b[i]) / 2) as unknown as Vec3;
    this.say_(`${id}: ${Math.round(this.room_.plan?.fill[id] ?? 0)}% full.`);
    const at = roomToStation(layout, route.room, { at: middle, turn: NO_TURN })?.at;
    const rack = route.on === undefined ? undefined : this.room_.matrixOf(route.on);
    // A run inside a rack is seen from behind it, level: from above the roof would hide it
    if (at && rack) this.room_.view.go(new Vector3(...at).addScaledVector(new Vector3(0, 0.1, -1).transformDirection(rack), 1.6).toArray() as unknown as Vec3, at);
    else if (at) this.room_.view.focus(at, 1.8);
    this.isDirty_ = true;
  }

  /* Edits */

  private edit_(done: { ok: true; layout: SiteLayout } | { ok: false; reason: Problem }, message: string): void {
    if (done.ok === false) {
      this.say_(problemText(done.reason), true);
      this.panel_();
      return;
    }
    this.apply_(done.layout, message);
  }

  private place_(part: PartKey, rack: string, u: number): void {
    const drop = dropUnit(this.session_.layout, catalog, part, { rack, u });
    if (drop.fit === 'refused') {
      this.say_(drop.why, true);
      this.panel_();
      return;
    }
    this.apply_(drop.layout, drop.other ? `Swapped ${part} with ${drop.other}.` : `Moved ${part}.`);
  }

  private add_(model: string, rack: string): void {
    const { layout } = this.session_;
    if (catalog[model].rackUnits === undefined) {
      const { y, room } = this.room_.floorUnder(this.room_.view.target);
      const plan = layout.rooms.find((r) => r.id === room);
      const local = new Vector3(this.room_.view.target.x, y, this.room_.view.target.z);
      if (plan) local.sub(new Vector3(...plan.at)).applyAxisAngle(new Vector3(0, 1, 0), (-plan.turn * Math.PI) / 180);
      const done = addItem(layout, catalog, model, room, [local.x, local.y, local.z].map((n) => Math.round(n * 1000) / 1000) as unknown as Vec3);
      if (done.ok === false) return this.say_(problemText(done.reason), true);
      this.selected_ = done.part;
      this.apply_(done.layout, `Added ${done.part}.`);
      return;
    }
    const [u] = freeSlots(layout, catalog, rack, model);
    if (u === undefined)
      return this.say_(`${layout.racks.find((r) => r.id === rack)?.label} has no free space of ${catalog[model].rackUnits} U. Delete or move something first.`, true);
    const done = addUnit(layout, catalog, model, { rack, u });
    if (done.ok === false) return this.say_(problemText(done.reason), true);
    this.selected_ = done.part;
    this.apply_(done.layout, `Added ${done.part} at U${u + 1}.`);
  }

  private delete_(): void {
    const { layout } = this.session_;
    if (this.cable_ !== undefined && this.selected_ === undefined) {
      void this.apply_(removeCable(layout, this.cable_), `Removed ${this.cable_}.`);
      return;
    }
    const part = this.selected_;
    const found = part === undefined ? undefined : findPart(layout, part);
    if (part === undefined || !found) return;
    const done = 'unit' in found ? removeUnit(layout, part) : removeItem(layout, part);
    if (done.ok === false) return this.say_(problemText(done.reason), true);
    this.selected_ = undefined;
    this.apply_(done.layout, `Deleted ${part} and ${done.cables.length} cables.`);
  }

  private step_(way: 'undo' | 'redo'): void {
    this.session_[way]();
    this.say_(way === 'undo' ? 'Undone.' : 'Redone.');
    void this.refresh_();
  }

  private async save_(): Promise<void> {
    // A second press while the first is on its way would download and write twice
    if (this.isSaving_) return;
    this.isSaving_ = true;
    const { layout, text } = this.session_;
    this.say_('Saving ...');
    this.panel_();
    download(this.site_, text);
    const { written, message } = await saveToRepo(this.site_, text);
    this.isSaving_ = false;
    if (this.isClosed_) return;
    if (written) this.session_.saved(layout);
    this.say_(message, !written);
    this.mark_();
    this.panel_();
  }

  private pickFile_(): void {
    const input = this.fileInput_;
    input.onchange = () => {
      const [file] = input.files ?? [];
      // So that the same file can be chosen again after it was mended
      input.value = '';
      if (file) void this.openFile_(file);
    };
    input.click();
  }

  /** Shows the layout of a file as one step, which Undo takes back */
  private async openFile_(file: File): Promise<void> {
    const no = (why: string) => this.say_(`${file.name} was not opened: ${why}.`, true);
    try {
      const read = readLayout(await file.text(), this.session_.file.station, catalog);
      if (read.ok === false) return no(read.why);
      this.session_.openLayout(read.layout);
      this.say_(`Opened ${file.name}. Undo takes it back.`);
      await this.refresh_();
    } catch (error) {
      no(String(error));
    }
  }

  private toggleDoors_(): void {
    this.areDoorsShown_ = !this.areDoorsShown_;
    this.room_.showDoors(this.areDoorsShown_);
    this.room_.redraw();
    this.isDirty_ = true;
    this.panel_();
  }

  private setCabling_(isOn: boolean): void {
    this.isCabling_ = isOn;
    this.firstPort_ = undefined;
    this.room_.showPorts(isOn);
    this.say_(isOn ? 'Click two connectors to join them. Green is free, blue has a cable.' : 'Drag a part to move it.');
    this.isDirty_ = true;
    this.panel_();
  }

  private chooseCable_(id: string): void {
    this.cable_ = id;
    this.room_.lightCable(id);
    this.isDirty_ = true;
  }

  private choosePort_(x: number, y: number): boolean {
    let best: { ref: PortRef; gap: number } | undefined;
    const eye = this.room_.view.camera.position;
    let depth = Number.POSITIVE_INFINITY;
    for (const { ref, at } of this.room_.ports()) {
      const p = this.room_.screenOf(at);
      if (!p) continue;
      const gap = Math.hypot(p.x - x, p.y - y);
      const far = eye.distanceTo(new Vector3(...at));
      // The nearest to the pointer; of those that fall together, the nearest to the eye
      if (gap <= PORT_PX && (!best || gap < best.gap - 2 || (gap < best.gap + 2 && far < depth))) {
        best = { ref, gap };
        depth = far;
      }
    }
    if (!best) return false;
    if (this.firstPort_ === undefined) {
      this.firstPort_ = best.ref;
      this.say_(`${best.ref}: now click the other end.`);
    } else {
      const done = addCable(this.session_.layout, catalog, this.firstPort_, best.ref);
      this.firstPort_ = undefined;
      if (done.ok === false) this.say_(`No cable: ${done.why}`, true);
      else {
        this.cable_ = done.id;
        this.selected_ = undefined;
        void this.apply_(done.layout, `Added ${done.id}.${done.note ? ` ${done.note}` : ''}`).then((isDrawn) => {
          if (isDrawn) return;
          // Some plugs have no drawing yet: such a cable would stop the room from being drawn
          this.session_.undo();
          void this.refresh_().then(() => this.say_('No cable: there is no drawing of that plug yet.', true));
        });
      }
    }
    this.room_.showPorts(true, this.firstPort_);
    this.isDirty_ = true;

    return true;
  }

  /* The pointer and the keys */

  private listen_(): void {
    const { signal } = this.abort_;
    const canvas = this.canvas_;
    canvas.addEventListener('pointerdown', (e) => this.pointerDown_(e), { signal });
    canvas.addEventListener('pointermove', (e) => this.pointerMove_(e), { signal });
    canvas.addEventListener('pointerup', (e) => this.pointerUp_(e), { signal });
    canvas.addEventListener('pointercancel', () => this.cancelDrag_(), { signal });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.room_.view.zoom(e.deltaY);
        this.isDirty_ = true;
      },
      { signal, passive: false }
    );
    window.addEventListener('resize', () => this.resize_(), { signal });
    window.addEventListener('keydown', (e) => this.key_(e), { signal, capture: true });
  }

  private resize_(): void {
    const { clientWidth, clientHeight } = this.canvas_;
    this.room_.resize(clientWidth, clientHeight);
    this.isDirty_ = true;
  }

  /** -1 to 1 from left and bottom */
  private ndc_(e: PointerEvent): [number, number] {
    return [(e.offsetX / this.canvas_.clientWidth) * 2 - 1, 1 - (e.offsetY / this.canvas_.clientHeight) * 2];
  }

  private pointerDown_(e: PointerEvent): void {
    this.canvas_.setPointerCapture(e.pointerId);
    this.down_ = { x: e.offsetX, y: e.offsetY, lastX: e.offsetX, lastY: e.offsetY };
    if (e.button !== 0) {
      this.drag_ = { kind: e.button === 2 ? 'turn' : 'shift' };
      return;
    }
    const hit = this.isCabling_ ? undefined : this.room_.pickPart(...this.ndc_(e));
    const found = hit && findPart(this.session_.layout, hit.part);
    if (!hit || !found || e.ctrlKey) {
      this.drag_ = { kind: 'turn' };
      return;
    }
    const from = this.session_.layout;
    if ('unit' in found) {
      const base = this.room_.matrixOf(found.rack.id);
      const local = base ? hit.point.clone().applyMatrix4(base.clone().invert()) : new Vector3();
      this.drag_ = { kind: 'unit', part: hit.part, grab: local.y / RACK_UNIT - found.unit.u, from, key: `${found.rack.id} ${found.unit.u}` };
    } else {
      this.drag_ = { kind: 'item', part: hit.part, from, start: hit.point.clone(), isUp: e.shiftKey };
    }
  }

  private pointerMove_(e: PointerEvent): void {
    const drag = this.drag_;
    if (!drag) return;
    const [dx, dy] = [e.offsetX - this.down_.lastX, e.offsetY - this.down_.lastY];
    this.down_.lastX = e.offsetX;
    this.down_.lastY = e.offsetY;
    if (drag.kind !== 'unit' && drag.kind !== 'item') {
      this.room_.view[drag.kind](dx, dy);
      this.isDirty_ = true;
      return;
    }
    if (Math.hypot(e.offsetX - this.down_.x, e.offsetY - this.down_.y) < CLICK_PX) return;
    if (!drag.isMoving) {
      drag.isMoving = true;
      this.selected_ = drag.part;
      this.cable_ = undefined;
      this.room_.lightCable(undefined);
      this.room_.setContactShading(false);
      if (drag.kind === 'unit') this.lightSlots_(drag);
    }
    if (drag.kind === 'unit') this.dragUnit_(drag, ...this.ndc_(e));
    else this.dragItem_(drag, ...this.ndc_(e));
  }

  private slots_: Parameters<EditorRoom['showSlots']>[0] = [];

  private lightSlots_(drag: UnitDrag): void {
    const { from, part } = drag;
    const found = findPart(from, part);
    if (!found || !('unit' in found)) return;
    const { model } = found.unit;
    const free = from.racks.flatMap((r) => freeSlots(from, catalog, r.id, model, part).map((u) => ({ rack: r.id, u, height: 1, color: 'free' as const })));
    const swaps = from.racks.flatMap((r) =>
      r.units
        .filter((o) => o.part !== part && dropUnit(from, catalog, part, { rack: r.id, u: o.u }).fit === 'swap')
        .map((o) => ({ rack: r.id, u: o.u, height: this.session_.heightOf(o.model), color: 'swap' as const }))
    );
    this.slots_ = [...free, ...swaps];
    this.room_.showSlots(this.slots_);
  }

  /** The rack and rack unit under the pointer, on the face of the rack that the eye sees */
  private slotAt_(drag: UnitDrag, x: number, y: number): { rack: string; u: number } | undefined {
    const ray = this.room_.ray(x, y).ray;
    let best: { rack: string; u: number; far: number } | undefined;
    for (const rack of drag.from.racks) {
      const base = this.room_.matrixOf(rack.id);
      if (!base) continue;
      const inverse = base.clone().invert();
      const local = ray.clone().applyMatrix4(inverse);
      const face = local.origin.z > -0.45 ? 0 : -0.8;
      const hit = local.intersectPlane(new Plane(new Vector3(0, 0, 1), -face), new Vector3());
      if (!hit || Math.abs(hit.x) > (rack.width ?? 0.6) / 2 || hit.y < -0.1 || hit.y > rack.height * RACK_UNIT + 0.1) continue;
      const far = hit.distanceTo(local.origin);
      if (!best || far < best.far) best = { rack: rack.id, u: Math.round(hit.y / RACK_UNIT - drag.grab), far };
    }

    return best;
  }

  private dragUnit_(drag: UnitDrag, x: number, y: number): void {
    const to = this.slotAt_(drag, x, y);
    const key = to ? `${to.rack} ${to.u}` : '';
    if (!to || key === drag.key) return;
    drag.key = key;
    const started = performance.now();
    drag.drop = dropUnit(drag.from, catalog, drag.part, to);
    const { drop } = drag;
    const found = findPart(drag.from, drag.part);
    const height = found && 'unit' in found ? this.session_.heightOf(found.unit.model) : 1;
    void this.show_(drop.fit === 'refused' ? drag.from : drop.layout).then(() => {
      this.measured_(started);
      this.mark_();
      this.room_.showSlots([...this.slots_, { ...to, height, color: drop.fit === 'refused' ? 'refused' : drop.fit, isStrong: true }]);
      const rack = drag.from.racks.find((r) => r.id === to.rack)?.label;
      if (drop.fit === 'refused') this.say_(drop.why, true);
      else this.say_(`${rack}, U${to.u + 1}: ${drop.fit === 'swap' ? `swaps with ${drop.other}` : 'free'}`);
    });
  }

  private dragItem_(drag: ItemDrag, x: number, y: number): void {
    const ray = this.room_.ray(x, y).ray;
    // On its surface: level with where it was taken. With Shift, up and down on a plane that faces the eye.
    const facing = this.room_.view.camera.getWorldDirection(new Vector3()).setY(0).normalize();
    const plane = new Plane().setFromNormalAndCoplanarPoint(drag.isUp ? facing : new Vector3(0, 1, 0), drag.start);
    const hit = ray.intersectPlane(plane, new Vector3());
    if (!hit) return;
    const by = hit.sub(drag.start);
    if (drag.isUp) by.set(0, by.y, 0);
    by.applyMatrix4(new Matrix4().copy(this.room_.frameOf(drag.part)).invert());
    const started = performance.now();
    const done = nudgeItem(drag.from, drag.part, [Math.round(by.x * 1000) / 1000, Math.round(by.y * 1000) / 1000, Math.round(by.z * 1000) / 1000]);
    if (done.ok === false) return;
    drag.next = done.layout;
    void this.show_(done.layout).then(() => {
      this.measured_(started);
      this.mark_();
    });
  }

  private measured_(started: number): void {
    this.moveMs.push(performance.now() - started);
    if (this.moveMs.length > 200) this.moveMs.shift();
    this.root_.dataset.moveMs = String(Math.round(this.moveMs.at(-1) ?? 0));
  }

  private pointerUp_(e: PointerEvent): void {
    const drag = this.drag_;
    this.drag_ = undefined;
    const isClick = Math.hypot(e.offsetX - this.down_.x, e.offsetY - this.down_.y) < CLICK_PX;
    if (!drag) return;
    this.room_.setContactShading(true);
    if (isClick && e.button === 0) {
      this.click_(e);
      return;
    }
    if (drag.kind === 'unit') {
      this.slots_ = [];
      const { drop } = drag;
      if (drop && drop.fit !== 'refused' && drop.layout !== drag.from) this.apply_(drop.layout, drop.other ? `Swapped ${drag.part} with ${drop.other}.` : `Moved ${drag.part}.`);
      else {
        if (drop?.fit === 'refused') this.say_(drop.why, true);
        void this.refresh_();
      }
    } else if (drag.kind === 'item') {
      if (drag.next) this.apply_(drag.next, `Moved ${drag.part}.`);
      else void this.refresh_();
    }
  }

  private cancelDrag_(): void {
    this.drag_ = undefined;
    this.slots_ = [];
    this.room_.setContactShading(true);
    void this.refresh_();
  }

  private click_(e: PointerEvent): void {
    if (this.isCabling_ && this.choosePort_(e.offsetX, e.offsetY)) return;
    const [x, y] = this.ndc_(e);
    const cable = this.room_.pickCable(x, y);
    const part = this.isCabling_ ? undefined : this.room_.pickPart(x, y)?.part;
    this.cable_ = part === undefined ? cable : undefined;
    this.selected_ = part !== undefined && findPart(this.session_.layout, part) ? part : undefined;
    this.room_.lightCable(this.cable_);
    this.mark_();
    this.panel_();
  }

  private key_(e: KeyboardEvent): void {
    const isTyping = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    const name = e.key.toLowerCase();
    let act: (() => void) | undefined;
    if ((e.ctrlKey || e.metaKey) && (name === 'z' || name === 'y')) act = () => this.step_(name === 'y' || e.shiftKey ? 'redo' : 'undo');
    else if (!isTyping && e.key === 'Delete') act = () => this.delete_();
    else if (!isTyping && e.key === 'Escape') {
      act = () => {
        if (this.drag_) return this.cancelDrag_();
        this.selected_ = this.cable_ = this.firstPort_ = undefined;
        void this.refresh_();
      };
    } else if (!isTyping && this.selected_ !== undefined) act = this.stepKey_(e, this.selected_);
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }

  /** Arrows move along the floor, Page Up and Down in height, [ and ] turn. Shift: ten times; Alt: a tenth. */
  private stepKey_(e: KeyboardEvent, part: PartKey): (() => void) | undefined {
    const found = findPart(this.session_.layout, part);
    if (!found) return undefined;
    if ('unit' in found) {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];

      return by === undefined ? undefined : () => this.place_(part, found.rack.id, found.unit.u + by);
    }
    const step = e.shiftKey ? 0.1 : e.altKey ? 0.001 : 0.01;
    const { right, away } = this.room_.view.axes();
    const way: Record<string, readonly number[]> = {
      ArrowRight: right,
      ArrowLeft: right.map((n) => -n),
      ArrowUp: away,
      ArrowDown: away.map((n) => -n),
      PageUp: [0, 1, 0],
      PageDown: [0, -1, 0],
    };
    const turn = e.key === ']' ? 15 : e.key === '[' ? -15 : 0;
    const direction = way[e.key];
    if (!direction && !turn) return undefined;

    return () => {
      const by = new Vector3(...((direction ?? [0, 0, 0]) as [number, number, number])).applyMatrix4(new Matrix4().copy(this.room_.frameOf(part)).invert()).multiplyScalar(step);
      this.edit_(nudgeItem(this.session_.layout, part, [by.x, by.y, by.z], turn), `Moved ${part}.`);
    };
  }

  /* For the browser test: where things are on screen */

  /** A pixel where a click takes this part: the nearest one to its middle that nothing covers */
  screenOfPart(part: PartKey): { x: number; y: number } | undefined {
    const box = this.room_.boxOf(part);
    const middle = box && this.room_.screenOf(box.getCenter(new Vector3()).toArray() as unknown as Vec3);
    if (!box || !middle) return undefined;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => this.room_.screenOf([i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z]));
    const xs = corners.map((c) => c?.x ?? middle.x);
    const ys = corners.map((c) => c?.y ?? middle.y);
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= 20; i++) {
      for (let k = 0; k <= 20; k++)
        points.push({ x: Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 20, y: Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * k) / 20 });
    }
    points.sort((a, b) => Math.hypot(a.x - middle.x, a.y - middle.y) - Math.hypot(b.x - middle.x, b.y - middle.y));
    const { clientWidth, clientHeight } = this.canvas_;

    return points.find(
      (p) => p.x > 0 && p.y > 0 && p.x < clientWidth && p.y < clientHeight && this.room_.pickPart((p.x / clientWidth) * 2 - 1, 1 - (p.y / clientHeight) * 2)?.part === part
    );
  }

  /** The middle of a slot on the face of the rack that the eye sees, as `slotAt_` reads it */
  screenOfSlot(rack: string, u: number, height = 1): { x: number; y: number } | undefined {
    const base = this.room_.matrixOf(rack);
    if (!base) return undefined;
    const eye = this.room_.view.camera.position.clone().applyMatrix4(base.clone().invert());
    const at = new Vector3(0, (u + height / 2) * RACK_UNIT, eye.z > -0.45 ? 0 : -0.8).applyMatrix4(base);

    return this.room_.screenOf([at.x, at.y, at.z]);
  }

  screenOfPort(ref: PortRef): { x: number; y: number } | undefined {
    const at = this.room_.placement.port(ref)?.at;

    return at && this.room_.screenOf(at);
  }

  lookAt(at: PortRef, distance = 0.6): void {
    const port = this.room_.placement.port(at)?.at;
    if (port) this.room_.view.focus(port, distance);
    this.isDirty_ = true;
  }

  lookAtPart(part: PartKey, distance = 1.2): void {
    const box = this.room_.boxOf(part);
    if (box) this.room_.view.focus(box.getCenter(new Vector3()).toArray() as unknown as Vec3, distance);
    this.isDirty_ = true;
  }

  get text(): string {
    return this.session_.text;
  }

  get layout(): SiteLayout {
    return this.session_.layout;
  }
}
