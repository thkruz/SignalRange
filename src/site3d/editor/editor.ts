/**
 * @file editor - The level editor on screen: the pointer, the keys and the panel
 * @description For developers only. `EditSession` decides what an edit does, `EditorRoom` draws it.
 */

import { loadAllCampaigns } from '@app/campaigns/campaign-loader';
import { CampaignManager } from '@app/campaigns/campaign-manager';
import { PILOTS_ID } from '@app/campaigns/nats/pilots/pilots-gate';
import { useRoomsOf } from '@app/cctv/indoor/room-plan';
import { Router } from '@app/router';
import { SITES, type StationSite } from '@app/site3d/sites';
import { Matrix4, Plane, Vector3 } from 'three';
import catalogFile from '../catalog/parts-catalog.json';
import { addItem, addUnit, freeSlots, moveItem, removeItem, removeUnit, replaceItem, replaceUnit } from '../layout/edit';
import { type Clip, copyGroup, kindOfGroup, moveItems, moveUnits, pasteGroup, removeGroup, type Said, withStanding } from '../layout/group';
import { NO_TURN } from '../layout/pose';
import { isMild, type Problem } from '../layout/problems';
import { routePath } from '../layout/routes';
import type { PartKey, PartsCatalog, PortRef, SiteLayout, Vec3 } from '../layout/site-layout';
import { spotsOf } from '../layout/spots';
import { findPart, RACK_UNIT, roomToStation, splitRef } from '../layout/transform';
import { validate } from '../layout/validate';
import './editor.css';
import { effectsOf } from '../faults/effects';
import { subjectOf } from '../faults/variant';
import { button, el, numberField, section } from './dom';
import { FaultsPanel } from './faults-panel';
import { type LightRecord, SHELL, staleLight } from './light';
import { type BakeState, bakeState, bakeWords, startBake } from './light-bake';
import { lostParts, missionParts, missionsOf, missionsOfCampaign, namesOf, type StationMission } from './mission-parts';
import { newStation, stationFromRepo } from './new-station';
import { PlayWindow } from './play-window';
import { orderFindings, touchedBy } from './problem-order';
import { EditorRoom } from './room';
import { RoomsPanel } from './rooms-panel';
import { download, loadFromRepo, saveToRepo } from './save';
import { SceneRoom } from './scenes/scene-room';
import type { SceneSite } from './scenes/scene-site';
import { neededParts, notHere, SCENE_NAMES, sceneSite } from './scenes/scene-sites';
import { SceneViews, withPieces } from './scenes/scene-views';
import { addCable, type Drop, dropUnit, EditSession, nudgeItem, readLayout, removeCable } from './session';
import { spotUse } from './spot-use';
import { checkLayout, type StationProblem } from './station-plan/check-layout';
import { partName, problemText, roomName } from './words';

const stationCatalog = catalogFile as unknown as PartsCatalog;
/** Of the place that is open: a scene has parts of its own */
let catalog = stationCatalog;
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
  /** The view of the scene it is seen in */
  readonly view?: string;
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
/** Several parts at once: rack units by whole units, other things over the floor */
interface GroupDrag {
  readonly kind: 'group';
  readonly part: PartKey;
  readonly parts: ReadonlySet<PartKey>;
  readonly from: SiteLayout;
  readonly start: Vector3;
  readonly isUp: boolean;
  readonly grab: number;
  key: string;
  next?: SiteLayout;
  isMoving?: boolean;
}
/** A box drawn over the picture */
interface BoxDrag {
  readonly kind: 'box';
}
type Drag = ViewDrag | UnitDrag | ItemDrag | GroupDrag | BoxDrag;

/** Copied parts, kept in the browser so that another station's editor can paste them */
const CLIP_KEY = 'signal-range:level-editor:copied';
const MOVE_KEYS = 'Arrows: move. [ and ]: turn.';
const COPY_KEYS = 'Delete: remove. Ctrl+C: copy. Ctrl+X: cut. Ctrl+V: paste. Ctrl+D: duplicate.';
const MORE_KEYS = 'Shift+click: select more. Shift+drag from an empty place, or Alt+drag anywhere: select with a box.';

/** After the next picture is painted */
const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

export class LevelEditor {
  private readonly root_ = el('div', { className: 'level-editor' });
  private readonly canvas_ = el('canvas', { className: 'level-editor-canvas' });
  private readonly bar_ = el('div', { className: 'level-editor-bar' });
  private readonly side_ = el('div', { className: 'level-editor-side' });
  private readonly status_ = el('div', { className: 'level-editor-status' });
  private readonly abort_ = new AbortController();
  private readonly boxMark_ = el('div', { className: 'level-editor-box', hidden: true });
  private readonly fileInput_ = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  private room_!: EditorRoom;
  private session_!: EditSession;
  private one_: PartKey | undefined;
  /** What is selected when it is more than one part */
  private group_: ReadonlySet<PartKey> = new Set();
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
  private home_!: StationSite;
  /** The station whose missions this layout is tried in */
  private playedAs_ = '';
  private isSaving_ = false;
  /** The placement that the light was baked for, whatever was saved since */
  private light_: LightRecord = {};
  /** The bake of the light, where the server offers one */
  private bake_: BakeState | undefined;
  private bakeTimer_ = 0;
  private isPreview_ = false;
  private frame_ = 0;
  private isClosed_ = false;
  /** How long the last moves took, ms: the edit, the cables and their meshes */
  readonly moveMs: number[] = [];
  /** Moves of the pointer in all drags, to know the last one */
  private moves_ = 0;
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
  private missions_: readonly StationMission[] = [];
  /** Missions for developers only. They can be played here, but the station does not have to have what they need. */
  private pilots_: readonly StationMission[] = [];
  private needs_: ReadonlyMap<PartKey, readonly StationMission[]> = new Map();
  /** The mission in the list beside the button */
  private mission_ = '';
  private play_: PlayWindow | undefined;
  /** Set where this is not a station */
  private scene_: SceneSite | undefined;
  /** Set where the missions of a scene do not have the same things in it */
  private views_: SceneViews | undefined;
  private readonly rooms_ = new RoomsPanel(
    {
      layout: () => this.session_.layout,
      edit: (done, message) => this.edit_(done, message),
      view: () => {
        const { view } = this.room_;
        view.apply();

        return { eye: view.camera.position.toArray(), look: view.target.toArray() };
      },
      goTo: (spot) => this.goTo_(spot),
      chosenPart: () => this.selected_,
      use: (spot) => spotUse(this.session_.layout, spot, this.needs_, this.missions_.length),
      redraw: () => this.panel_(),
    },
    () => catalog
  );

  private readonly faults_ = new FaultsPanel(
    {
      layout: () => this.session_.layout,
      chosenPart: () => this.selected_,
      chosenCable: () => this.cable_,
      show: (fault, words) => {
        this.goToProblem_({ text: words, ...this.where_(subjectOf(fault)) });
        this.say_(words);
      },
      say: (message, isBad) => this.say_(message, isBad),
      redraw: () => this.panel_(),
    },
    catalog
  );

  constructor(private readonly site_: string) {
    this.root_.append(this.canvas_, this.bar_, this.side_, this.status_, this.boxMark_, this.fileInput_);
    document.body.append(this.root_);
  }

  async open(): Promise<void> {
    catalog = stationCatalog;
    // The parts a mission needs are in its steps and settings, which a menu card does not have
    await loadAllCampaigns();
    this.scene_ = await sceneSite(this.site_);
    if (this.scene_) return this.openScene_(this.scene_);
    // The files count, not the page, which may be older than a new station or its first bake
    const site = (await stationFromRepo(this.site_)) ?? (Object.hasOwn(SITES, this.site_) ? SITES[this.site_] : undefined);
    if (!site) {
      this.say_(`There is no layout for "${this.site_}". There is: ${[...Object.keys(SITES), ...SCENE_NAMES].join(', ')}.`);
      return;
    }
    this.say_('Loading the rooms and laying the cables ...');
    const [built, choices, text, light, bake] = await Promise.all([
      site.layout(),
      site.savedChoices(),
      loadFromRepo(this.site_),
      site.light(),
      bakeState(this.site_),
      this.faults_.load(),
    ]);
    this.bake_ = bake;
    this.light_ = bake?.light ?? light;
    const repo = text === undefined ? undefined : readLayout(text, built.station, catalog);
    const layout = repo?.ok ? repo.layout : built;
    this.home_ = site;
    useRoomsOf(site);
    // A copy that no mission is played in yet can be tried in the missions of the station it was made from
    const campaigns = CampaignManager.getInstance().getAllCampaigns();
    this.playedAs_ = this.site_;
    for (let at: string | undefined = this.site_; at !== undefined && this.missions_.length === 0; at = SITES[at]?.from) {
      this.playedAs_ = at;
      this.missions_ = missionsOf(at.toUpperCase(), campaigns);
      if (at === this.site_ && !SITES[at]) SITES[at] = site;
    }
    this.needs_ = missionParts(this.missions_, site);
    const pilots = CampaignManager.getInstance().getCampaign(PILOTS_ID);
    this.pilots_ = pilots ? missionsOf(this.playedAs_.toUpperCase(), [pilots]) : [];
    this.session_ = new EditSession(this.site_, layout, catalog, window.localStorage);
    this.room_ = await EditorRoom.create(this.canvas_, site, catalog, choices);
    await this.start_(repo?.ok === false ? repo.why : undefined);
  }

  /** The same for a scene that is not a station: no cables to lay and no light to bake */
  private async openScene_(scene: SceneSite): Promise<void> {
    this.say_('Loading the scene ...');
    catalog = scene.catalog;
    const text = await loadFromRepo(this.site_);
    const repo = text === undefined ? undefined : readLayout(text, scene.station, catalog);
    this.missions_ = missionsOfCampaign(scene.campaign, CampaignManager.getInstance().getAllCampaigns());
    this.needs_ = neededParts(scene, this.missions_);
    this.session_ = new EditSession(this.site_, repo?.ok ? repo.layout : scene.layout, catalog, window.localStorage);
    const room = await SceneRoom.of(this.canvas_, scene);
    this.room_ = room;
    this.views_ = await SceneViews.of(scene, this.session_.layout, room);
    if (this.views_) this.needs_ = withPieces(this.needs_, this.views_.views, this.missions_);
    await this.start_(repo?.ok === false ? repo.why : undefined);
  }

  /** Every thing here is a piece of one file, so none can be added, copied or taken away */
  private get isFixedSet_(): boolean {
    return this.scene_?.models.size === 0;
  }

  private showView_(name: string): void {
    this.choose_(this.chosen_.filter((part) => !this.views_?.isHidden(part)));
    void this.refresh_();
    this.say_(`Shown: ${name}.`);
  }

  /** @param whyNot Why the file in the repo was not used, if it was not */
  private async start_(whyNot: string | undefined): Promise<void> {
    const { layout } = this.session_;
    if (this.isClosed_) {
      this.room_.dispose();
      return;
    }
    const [first] = layout.spots.filter((s) => s.room === 'equipment');
    this.goTo_(first?.id ?? layout.spots[0].id);
    this.resize_();
    await this.refresh_();
    this.listen_();
    if (whyNot !== undefined) this.say_(`The repo file was not used: ${whyNot}. This is the layout this copy was built with.`, true);
    else
      this.say_(
        this.session_.isDraftStale ? 'The layout file changed since your last visit, so the kept work was not used.' : 'Drag a part to move it. Drag empty space to look around.'
      );
    this.root_.dataset.ready = 'true';
    if (this.bake_?.state === 'running') this.watchBake_();
    const loop = (): void => {
      this.frame_ = requestAnimationFrame(loop);
      if (!this.isDirty_ || this.room_.isCatchingUp) return;
      this.isDirty_ = false;
      this.room_.draw(0.016);
    };
    loop();
  }

  close(): void {
    this.isClosed_ = true;
    this.stopPlay_();
    cancelAnimationFrame(this.frame_);
    window.clearTimeout(this.checkTimer_);
    window.clearTimeout(this.bakeTimer_);
    this.abort_.abort();
    this.room_?.dispose();
    this.root_.remove();
  }

  private say_(message: string, isBad = false): void {
    this.status_.textContent = message;
    this.status_.classList.toggle('is-bad', isBad);
  }

  /* What is selected */

  private get selected_(): PartKey | undefined {
    return this.one_;
  }
  private set selected_(part: PartKey | undefined) {
    this.one_ = part;
    this.group_ = new Set();
  }

  private get chosen_(): readonly PartKey[] {
    return this.group_.size > 0 ? [...this.group_] : this.one_ === undefined ? [] : [this.one_];
  }

  private choose_(parts: Iterable<PartKey>): void {
    const list = [...new Set(parts)].filter((p) => findPart(this.session_.layout, p));
    this.selected_ = list.at(-1);
    if (list.length > 1) this.group_ = new Set(list);
  }

  private showChosen_(message: string): void {
    this.cable_ = undefined;
    this.room_.lightCable(undefined);
    this.mark_();
    this.panel_();
    this.say_(message);
  }

  /** What stands on the selected things, also what only rests on them without belonging to them */
  private takeStanding_(): void {
    const { layout } = this.session_;
    const all = withStanding(layout, this.chosen_);
    for (const part of this.chosen_) {
      const under = this.room_.boxOf(part);
      if (!under) continue;
      for (const item of layout.items) {
        const box = all.has(item.part) || item.on !== undefined ? undefined : this.room_.boxOf(item.part);
        const middle = box?.getCenter(new Vector3());
        if (!box || !middle || middle.x < under.min.x || middle.x > under.max.x || middle.z < under.min.z || middle.z > under.max.z) continue;
        // On its top or on a shelf of it, not on the floor below
        if (box.min.y < under.min.y + 0.1 || box.min.y > under.max.y + 0.03) continue;
        for (const each of withStanding(layout, [item.part])) all.add(each);
      }
    }
    this.choose_(all);
    this.showChosen_(`${this.chosen_.length} parts selected.`);
  }

  /** The parts whose middle is in the box and that the eye sees there */
  private inBox_(e: PointerEvent): PartKey[] {
    const { x, y } = this.down_;
    const [left, right] = [Math.min(x, e.offsetX), Math.max(x, e.offsetX)];
    const [top, bottom] = [Math.min(y, e.offsetY), Math.max(y, e.offsetY)];
    const { clientWidth, clientHeight } = this.canvas_;
    const seen = (px: number, py: number): PartKey | undefined => this.room_.pickPart((px / clientWidth) * 2 - 1, 1 - (py / clientHeight) * 2, false)?.part;
    const { layout } = this.session_;
    const found = new Set<PartKey>();
    const missed: { readonly part: PartKey; readonly at: { readonly x: number; readonly y: number } }[] = [];
    for (const { part } of [...layout.racks.flatMap((n) => n.units), ...layout.items]) {
      const middle = this.room_.boxOf(part)?.getCenter(new Vector3());
      const at = middle && this.room_.screenOf([middle.x, middle.y, middle.z]);
      if (!at || at.x < left || at.x > right || at.y < top || at.y > bottom) continue;
      if (seen(at.x, at.y) === part) found.add(part);
      else missed.push({ part, at });
    }
    // Something may stand before the middle of it: look at the rest of the box
    const waiting = new Set(missed.map((m) => m.part));
    for (let i = 0; waiting.size > 0 && i < 256; i++) {
      const part = seen(left + ((right - left) * ((i % 16) + 0.5)) / 16, top + ((bottom - top) * (Math.floor(i / 16) + 0.5)) / 16);
      if (part !== undefined && waiting.delete(part)) found.add(part);
    }

    return [...found];
  }

  /* Drawing what there is */

  /** False if the room could not be drawn, after saying so */
  private show_(layout: SiteLayout): Promise<boolean> {
    return this.draw_(async () => {
      await this.room_.show(layout, new Set(this.staleParts_(layout)));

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
    if (this.chosen_.some((part) => !findPart(layout, part))) this.choose_(this.chosen_);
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
    const kind = this.drag_?.kind;

    return kind === 'unit' || kind === 'item' || kind === 'group';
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
    // The check knows the wiring of the stations; the scenes have none in their file
    this.station_ = this.scene_ ? [] : checkLayout(layout, catalog, new Map(this.room_.plan?.cables.map((c) => [c.id, c.lengthM])));
    const took = performance.now() - started;
    this.swap_('problems', this.problems_());

    return took;
  }

  private staleParts_(layout: SiteLayout): PartKey[] {
    return this.scene_ ? [] : staleLight(this.light_, layout, catalog);
  }

  private mark_(): void {
    const stale = this.staleParts_(this.room_.layout);
    const chosen = new Set(this.chosen_);
    this.room_.mark([
      ...stale.filter((p) => !chosen.has(p)).map((part) => ({ part, color: 'stale' as const })),
      ...[...chosen].map((part) => ({ part, color: 'select' as const })),
    ]);
    this.isDirty_ = true;
  }

  private apply_(next: SiteLayout, message: string): Promise<boolean> {
    const why = this.scene_ && notHere(this.scene_, this.session_.layout, next);
    if (why !== undefined) {
      this.say_(why, true);
      this.panel_();
      return Promise.resolve(false);
    }
    this.session_.apply(next);
    this.say_(message);

    return this.refresh_();
  }

  /* The panel */

  private panel_(): void {
    const { layout } = this.session_;
    this.room_.showFaults(effectsOf(layout, this.faults_.variantFor(layout.station) ?? { faults: [] }));
    this.isDirty_ = true;
    const spots = el('select', { className: 'level-editor-spots', ariaLabel: 'Go to' }, el('option', { textContent: 'Go to ...', value: '' }));
    for (const s of layout.spots) spots.append(el('option', { value: s.id, textContent: s.name }));
    spots.onchange = () => this.goTo_(spots.value);
    this.bar_.replaceChildren(
      el('strong', { textContent: `${layout.station} level editor${this.session_.isChanged ? ' (unsaved)' : ''}` }),
      spots,
      ...(this.views_ ? [this.views_.choice((view) => this.showView_(view.name))] : []),
      button('Undo', () => this.step_('undo'), { disabled: !this.session_.canUndo }),
      button('Redo', () => this.step_('redo'), { disabled: !this.session_.canRedo }),
      ...(this.scene_
        ? []
        : [
            button('Cables', () => this.setCabling_(!this.isCabling_), { ariaPressed: String(this.isCabling_) }),
            button(this.areDoorsShown_ ? 'Hide doors' : 'Show doors', () => this.toggleDoors_()),
          ]),
      button(
        'Revert to file',
        () => {
          this.session_.revert();
          void this.refresh_();
        },
        { disabled: !this.session_.isChanged }
      ),
      ...(this.isFixedSet_ ? [] : [button('Paste', () => this.paste_(this.kept_()), { disabled: !this.kept_() })]),
      button('Open file', () => this.pickFile_()),
      button('Save', () => void this.save_(), { disabled: this.isSaving_ }),
      ...(this.scene_ ? [] : [button('New station from this one', () => this.newStation_()), ...this.playButtons_()])
    );
    const forStation = this.scene_ ? [] : [this.rooms_.rooms(), this.faults_.panel(), this.stale_()];
    const adding = this.isFixedSet_ ? [] : [this.adding_()];
    this.side_.replaceChildren(this.selection_(), ...adding, this.rooms_.spots(), ...forStation, this.problems_(), ...(this.scene_ ? [] : [this.fill_()]));
  }

  /** Asks for the id and the name, and opens the copy at once */
  private newStation_(): void {
    const id = el('input', { ariaLabel: 'Station id', placeholder: 'SH-02', maxLength: 5, required: true });
    const name = el('input', { ariaLabel: 'Station name', placeholder: 'Shetland', maxLength: 40, required: true });
    const why = el('p', { className: 'is-bad' });
    const make = button('Make the station', () => form.requestSubmit());
    const dialog = el('dialog', { className: 'level-editor-new', ariaLabel: 'New station' });
    const form = el(
      'form',
      {},
      el('strong', { textContent: `New station from ${this.session_.layout.station}` }),
      el('p', {
        textContent: `It starts as a copy of the saved files${this.session_.isChanged ? ', without your unsaved changes' : ''}. Models and light are shared until it has a light bake of its own.`,
      }),
      el('label', { textContent: 'Id ' }, id),
      el('label', { textContent: 'Name ' }, name),
      why,
      make,
      button('Cancel', () => dialog.close())
    );
    form.onsubmit = async (event) => {
      event.preventDefault();
      make.disabled = true;
      const made = await newStation(this.site_, id.value.trim().toUpperCase(), name.value.trim());
      if (this.isClosed_) return;
      make.disabled = false;
      if ('error' in made) {
        why.textContent = `No station was made: ${made.error}.`;
        return;
      }
      dialog.close();
      Router.getInstance().navigate(`/level-editor/${made.site}`);
    };
    dialog.onclose = () => dialog.remove();
    dialog.append(form);
    this.root_.append(dialog);
    dialog.showModal();
  }

  /* Playing the draft */

  private playButtons_(): HTMLElement[] {
    const list = el('select', { name: 'mission', ariaLabel: 'Mission to play' });
    const all = [...this.missions_, ...this.pilots_];
    for (const campaign of new Set(all.map((m) => m.campaign))) {
      const missions = all.filter((m) => m.campaign === campaign);
      list.append(el('optgroup', { label: campaign }, ...missions.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === this.mission_ }))));
    }
    list.onchange = () => {
      this.mission_ = list.value;
    };

    return [list, button('Play this layout', () => this.playLayout_(list.value), { disabled: all.length === 0 })];
  }

  private playLayout_(id: string): void {
    const mission = [...this.missions_, ...this.pilots_].find((m) => m.id === id);
    if (!mission || this.play_) return;
    const broken = this.faults_.trouble();
    if (broken !== undefined) return this.say_(`The deliberate faults do not fit this layout. ${broken}`, true);
    const { layout, text } = this.session_;
    if (this.checked_ !== layout) this.check_();
    const wrong = validate(layout, catalog).filter(isMild).length + this.station_.filter((p) => p.severity === 'error' && p.approved === undefined).length;
    if (wrong > 0 && !window.confirm(`This draft has ${wrong} connection ${wrong === 1 ? 'problem' : 'problems'}. Play it anyway?`)) return;
    this.play_ = new PlayWindow(
      this.root_,
      mission,
      {
        site: this.playedAs_,
        layoutText: text,
        assets: this.home_.assets,
        variant: this.faults_.variantFor(this.playedAs_.toUpperCase()),
        report: (signals) => this.faults_.measured(signals),
      },
      () => {
        this.stopPlay_();
        this.panel_();
        this.say_(`Back from the test run of ${mission.name}. Nothing of it was saved.`);
      }
    );
  }

  private stopPlay_(): void {
    this.play_?.close();
    this.play_ = undefined;
  }

  /** Asks before an edit takes away what a mission needs */
  private isAgreed_(next: SiteLayout): boolean {
    const { layout } = this.session_;
    const lines = lostParts(layout, next, this.needs_.keys()).map((part) => `${partName(layout, catalog, part)}: ${this.missionsWith_(part)}`);
    if (lines.length === 0 || window.confirm(`Missions need ${lines.length === 1 ? 'this part' : 'these parts'}.\n\n${lines.join('\n')}\n\nTake away anyway?`)) return true;
    this.say_('Nothing was changed.');

    return false;
  }

  private missionsWith_(part: PartKey): string {
    return namesOf(this.needs_.get(part) ?? [], this.missions_.length);
  }

  private groupPanel_(): HTMLElement {
    const { layout } = this.session_;
    const kind = kindOfGroup(layout, this.group_);
    const names = [...this.group_].map((part) =>
      el(
        'li',
        {},
        button(partName(layout, catalog, part), () => this.toggle_(part), { title: 'Take out of the selection' })
      )
    );

    return section(
      `Selected (${this.group_.size})`,
      ...(typeof kind === 'string' ? [] : [el('p', { className: 'level-editor-stale', textContent: kind.why })]),
      ...this.groupButtons_(),
      el('ul', { className: 'level-editor-group' }, ...names),
      el('small', { textContent: `${this.isFixedSet_ ? MOVE_KEYS : `${MOVE_KEYS} ${COPY_KEYS}`} ${MORE_KEYS}` })
    );
  }

  private groupButtons_(): HTMLElement[] {
    return [
      button('Select what stands on it', () => this.takeStanding_()),
      ...(this.isFixedSet_
        ? []
        : [
            button('Copy', () => void this.copy_()),
            button('Cut', () => void (this.copy_() && this.delete_())),
            button('Duplicate', () => this.duplicate_()),
            ...(this.group_.size > 0 ? [button('Delete', () => this.delete_())] : []),
          ]),
    ];
  }

  private toggle_(part: PartKey): void {
    const has = this.chosen_.includes(part);
    this.choose_(has ? this.chosen_.filter((p) => p !== part) : [...this.chosen_, part]);
    this.showChosen_(this.chosen_.length === 1 ? `${this.chosen_[0]} selected.` : `${this.chosen_.length} parts selected.`);
  }

  private selection_(): HTMLElement {
    if (this.group_.size > 0) return this.groupPanel_();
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
    if (!found || this.selected_ === undefined) return section('Selected', cables.length > 0 ? list : `Nothing. Click a part or a cable. ${MORE_KEYS}`);
    const part = this.selected_;
    const fields = el('div', { className: 'level-editor-fields' });
    const field = (label: string, value: number, step: number, commit: (n: number) => void): void => {
      fields.append(numberField(label, value, step, commit));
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
      if (!this.isAgreed_(done.layout)) {
        replace.value = '';
        return;
      }
      if ('part' in done) this.selected_ = done.part as PartKey;
      this.apply_(done.layout, `Replaced ${part}.${done.cables.length > 0 ? ` ${done.cables.length} cables came off.` : ''}`);
    };

    return section(
      'Selected',
      el('p', { textContent: partName(layout, catalog, part) }),
      ...(this.needs_.has(part) ? [el('small', { textContent: `Needed by ${this.missionsWith_(part)}.` })] : []),
      fields,
      ...(this.isFixedSet_ ? [] : [replace, button('Delete', () => this.delete_())]),
      ...this.groupButtons_(),
      list,
      el('small', { textContent: MORE_KEYS })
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
      if (units && this.scene_) continue;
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

    return section(
      'Add',
      model,
      ...(this.scene_ ? [] : [rack]),
      button('Add', () => this.add_(model.value, rack.value)),
      el('small', { textContent: this.scene_ ? 'It is put where you look.' : 'A rack unit goes to the lowest free slot of the rack; anything else where you look.' })
    );
  }

  private stale_(): HTMLElement {
    const stale = this.staleParts_(this.session_.layout);
    const { state, text } = bakeWords(this.bake_, stale.length, Date.now());
    const node = section(
      'Light',
      el('p', { className: state === 'done' ? '' : 'level-editor-stale', textContent: text }),
      ...(stale.length > 0 ? [el('ul', {}, ...stale.map((part) => el('li', { textContent: this.staleName_(part) })))] : []),
      ...(this.bake_ ? [button('Save and bake the light', () => void this.bakeLight_(), { disabled: this.isSaving_ || state === 'running' || stale.length === 0 })] : []),
      ...(stale.length > 0 || this.isPreview_ ? [button('Quick preview', () => this.togglePreview_(), { ariaPressed: String(this.isPreview_) })] : [])
    );
    node.dataset.section = 'light';
    node.dataset.bake = state;

    return node;
  }

  /** The bake reads the layout file, so the draft is written first. It goes on when the editor is closed. */
  private async bakeLight_(): Promise<void> {
    if (this.isSaving_ || this.bake_?.state === 'running') return;
    if (this.session_.isChanged && !(await this.save_())) return;
    const why = await startBake(this.site_);
    if (this.isClosed_) return;
    if (why) return this.say_(`The light was not baked: ${why}.`, true);
    this.say_('Baking the light. This takes some minutes.');
    this.bake_ = await bakeState(this.site_);
    this.panel_();
    this.watchBake_();
  }

  private watchBake_(): void {
    window.clearTimeout(this.bakeTimer_);
    this.bakeTimer_ = window.setTimeout(async () => {
      const now = await bakeState(this.site_);
      if (this.isClosed_) return;
      if (now && now.state !== 'running') return void this.baked_(now);
      this.bake_ = now ?? this.bake_;
      this.swap_('light', this.stale_());
      this.watchBake_();
    }, 3000);
  }

  private async baked_(now: BakeState): Promise<void> {
    this.bake_ = now;
    this.light_ = now.light;
    if (now.state === 'done') {
      this.isPreview_ = false;
      this.room_.setPreview(false);
      Object.assign(this.home_, { assets: (await stationFromRepo(this.site_))?.assets ?? this.home_.assets });
      await this.draw_(async () => {
        await this.room_.renewLight();
        await this.room_.show(this.session_.layout, new Set(this.staleParts_(this.session_.layout)));

        return true;
      });
      if (this.isClosed_) return;
    }
    this.say_(now.state === 'done' ? `The light is baked: ${now.message}.` : `The bake failed, and the old light was kept: ${now.message}`, now.state !== 'done');
    this.mark_();
    this.panel_();
  }

  private togglePreview_(): void {
    this.isPreview_ = !this.isPreview_;
    this.room_.setPreview(this.isPreview_);
    void this.refresh_();
  }

  private staleName_(part: PartKey): string {
    if (part.startsWith(SHELL)) return `Walls and lights of the ${roomName(part.slice(SHELL.length))}`;

    return findPart(this.session_.layout, part) ? partName(this.session_.layout, catalog, part) : `${part} (removed)`;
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
    const listed = section(`Problems (${count})`, el('ul', { className: 'level-editor-problems' }, ...open), ...(notes.length > 0 ? [more] : []));
    listed.dataset.section = 'problems';

    return listed;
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
    const spot = subject.startsWith('spot ') ? spotsOf(layout, catalog).find((s) => `spot ${s.id}` === subject) : undefined;
    if (spot) return { at: spot.eye };
    const route = layout.routes.find((q) => q.id === subject);
    const path = route && routePath(layout, catalog, route);
    if (route && path?.ok) return { at: roomToStation(layout, route.room, { at: path.path[0], turn: NO_TURN })?.at };
    const port = subject.includes(':') ? placement.port(subject) : undefined;
    const part = splitRef(subject).part;

    return findPart(layout, part) ? { part, at: port?.at ?? placement.place(part, [0, 0, 0]), out: port?.out } : {};
  }

  private problemList_(): Entry[] {
    const checked = validate(this.session_.layout, catalog).map((p: Problem) => ({ text: problemText(p), ...this.where_(p.subject) }));
    const laid = (this.room_.plan?.warnings ?? []).map((w) => ({ text: w.reason.startsWith(w.cable) ? w.reason : `${w.cable}: ${w.reason}`, cable: w.cable, at: w.at }));

    return [...checked, ...laid, ...(this.views_?.problems(this.session_.layout, catalog) ?? [])];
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

    const filled = section('Tray and lacing fill', el('ul', { className: 'level-editor-fill' }, ...rows));
    filled.dataset.section = 'fill';

    return filled;
  }

  /* Going places */

  private goTo_(spotId: string): void {
    const { layout } = this.session_;
    const spot = spotsOf(layout, catalog).find((s) => s.id === spotId);
    if (!spot) return;
    const station = (at: Vec3): Vec3 => roomToStation(layout, spot.room, { at, turn: NO_TURN })?.at ?? at;
    this.room_.view.go(station(spot.eye), station(spot.look));
    this.isDirty_ = true;
  }

  private goToProblem_(p: Entry): void {
    if (p.view !== undefined && this.views_?.show(p.view)) void this.refresh_();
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

  /* Several parts at once */

  private applyGroup_(done: Said, message: string): void {
    if (done.ok === false) return this.say_(done.why, true);
    if (done.layout !== this.session_.layout) void this.apply_(done.layout, message);
  }

  private copied_(): Clip | undefined {
    const done = copyGroup(this.session_.layout, this.chosen_);
    if (done.ok === false) {
      this.say_(done.why, true);

      return undefined;
    }

    return done.clip;
  }

  /** @returns Whether it is copied */
  private copy_(): boolean {
    const clip = this.copied_();
    if (!clip) return false;
    try {
      window.localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    } catch {
      this.say_('Not copied: the browser has no room to keep it.', true);

      return false;
    }
    this.panel_();
    this.say_(`Copied ${clip.units.length + clip.items.length} parts and ${clip.cables.length} cables. Paste here or in the editor of another station.`);

    return true;
  }

  private kept_(): Clip | undefined {
    try {
      const clip = JSON.parse(window.localStorage.getItem(CLIP_KEY) ?? 'null') as Clip | null;

      return clip && [clip.units, clip.items, clip.cables, clip.routes].every((list) => Array.isArray(list)) && clip.bases ? clip : undefined;
    } catch {
      return undefined;
    }
  }

  /** Beside the parts that it copies */
  private duplicate_(): void {
    const clip = this.copied_();
    if (!clip) return;
    const first = clip.items.find((i) => i.on === undefined);
    this.paste_(clip, first && { room: first.room, at: [first.at[0] + 0.5, first.at[2] + 0.5] });
  }

  private paste_(clip: Clip | undefined, beside?: { readonly room: string; readonly at: readonly [number, number] }): void {
    if (!clip) return this.say_('Nothing to paste. Select parts and copy them first.', true);
    const { layout } = this.session_;
    const from = clip.units[0] && layout.racks.find((rack) => rack.units.some((n) => n.part === clip.units[0].part));
    const done = pasteGroup(layout, catalog, clip, {
      ...(beside ?? this.lookedAt_()),
      rack: (this.addRack_ || from?.id) ?? layout.racks[0]?.id ?? '',
      models: this.room_.models,
    });
    if (done.ok === false) return this.say_(done.why, true);
    this.cable_ = undefined;
    const added = withStanding(done.layout, done.parts);
    this.selected_ = done.parts.at(-1);
    if (added.size > 1) this.group_ = added;
    void this.apply_(done.layout, `Added ${clip.units.length + clip.items.length} parts and ${done.cables} cables.`);
  }

  /** The place on the floor that the camera looks at, measured in its room */
  private lookedAt_(): { readonly room: string; readonly at: readonly [number, number] } {
    const { target } = this.room_.view;
    const { room } = this.room_.floorUnder(target);
    const plan = this.session_.layout.rooms.find((n) => n.id === room);
    const local = target.clone();
    if (plan) local.sub(new Vector3(...plan.at)).applyAxisAngle(new Vector3(0, 1, 0), (-plan.turn * Math.PI) / 180);

    return { room, at: [Math.round(local.x * 100) / 100, Math.round(local.z * 100) / 100] };
  }

  private delete_(): void {
    const { layout } = this.session_;
    if (this.group_.size > 0) {
      const done = removeGroup(layout, catalog, this.group_);
      if (done.ok === false) return this.say_(problemText(done.reason), true);
      if (!this.isAgreed_(done.layout)) return;
      this.selected_ = undefined;
      void this.apply_(done.layout, `Deleted ${done.parts} parts and ${done.cables} cables.`);
      return;
    }
    if (this.cable_ !== undefined && this.selected_ === undefined) {
      void this.apply_(removeCable(layout, this.cable_), `Removed ${this.cable_}.`);
      return;
    }
    const part = this.selected_;
    const found = part === undefined ? undefined : findPart(layout, part);
    if (part === undefined || !found) return;
    const done = 'unit' in found ? removeUnit(layout, catalog, part) : removeItem(layout, catalog, part);
    if (done.ok === false) return this.say_(problemText(done.reason), true);
    if (!this.isAgreed_(done.layout)) return;
    this.selected_ = undefined;
    this.apply_(done.layout, `Deleted ${part} and ${done.cables.length} cables.`);
  }

  private step_(way: 'undo' | 'redo'): void {
    this.session_[way]();
    this.say_(way === 'undo' ? 'Undone.' : 'Redone.');
    void this.refresh_();
  }

  private async save_(): Promise<boolean> {
    // A second press while the first is on its way would download and write twice
    if (this.isSaving_) return false;
    this.isSaving_ = true;
    const { layout, text } = this.session_;
    this.say_('Saving ...');
    this.panel_();
    download(this.site_, text);
    const { written, message } = await saveToRepo(this.site_, text);
    this.isSaving_ = false;
    if (this.isClosed_) return written;
    if (written) this.session_.saved(layout);
    this.say_(message, !written);
    this.mark_();
    this.panel_();

    return written;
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
    this.panel_();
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
    if (e.altKey || (e.shiftKey && !found && !this.isCabling_)) {
      this.drag_ = { kind: 'box' };
      return;
    }
    if (!hit || !found || e.ctrlKey) {
      this.drag_ = { kind: 'turn' };
      return;
    }
    const from = this.session_.layout;
    const parts = withStanding(from, this.group_);
    if ('unit' in found) {
      const base = this.room_.matrixOf(found.rack.id);
      const local = base ? hit.point.clone().applyMatrix4(base.clone().invert()) : new Vector3();
      const at = { part: hit.part, grab: local.y / RACK_UNIT - found.unit.u, from, key: `${found.rack.id} ${found.unit.u}` };
      this.drag_ = parts.has(hit.part) ? { kind: 'group', ...at, parts, start: hit.point.clone(), isUp: false } : { kind: 'unit', ...at };
    } else if (parts.has(hit.part)) {
      this.drag_ = { kind: 'group', part: hit.part, parts, from, start: hit.point.clone(), isUp: e.shiftKey, grab: 0, key: '' };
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
    if (drag.kind === 'box') return this.drawBox_(e);
    if (drag.kind !== 'unit' && drag.kind !== 'item' && drag.kind !== 'group') {
      this.room_.view[drag.kind](dx, dy);
      this.isDirty_ = true;
      return;
    }
    if (Math.hypot(e.offsetX - this.down_.x, e.offsetY - this.down_.y) < CLICK_PX) return;
    if (!drag.isMoving) {
      drag.isMoving = true;
      if (drag.kind !== 'group') this.selected_ = drag.part;
      this.cable_ = undefined;
      this.room_.lightCable(undefined);
      this.room_.setContactShading(false);
      if (drag.kind === 'unit') this.lightSlots_(drag);
    }
    if (drag.kind === 'unit') this.dragUnit_(drag, ...this.ndc_(e));
    else if (drag.kind === 'group') this.dragGroup_(drag, ...this.ndc_(e));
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
  private slotAt_(drag: UnitDrag | GroupDrag, x: number, y: number): { rack: string; u: number } | undefined {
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
    this.follow_(drop.fit === 'refused' ? drag.from : drop.layout, started, () => {
      this.room_.showSlots([...this.slots_, { ...to, height, color: drop.fit === 'refused' ? 'refused' : drop.fit, isStrong: true }]);
      const rack = drag.from.racks.find((r) => r.id === to.rack)?.label;
      if (drop.fit === 'refused') this.say_(drop.why, true);
      else this.say_(`${rack}, U${to.u + 1}: ${drop.fit === 'swap' ? `swaps with ${drop.other}` : 'free'}`);
    });
  }

  private drawBox_(e: PointerEvent): void {
    const { offsetLeft, offsetTop } = this.canvas_;
    const { x, y } = this.down_;
    this.boxMark_.hidden = false;
    Object.assign(this.boxMark_.style, {
      left: `${offsetLeft + Math.min(x, e.offsetX)}px`,
      top: `${offsetTop + Math.min(y, e.offsetY)}px`,
      width: `${Math.abs(e.offsetX - x)}px`,
      height: `${Math.abs(e.offsetY - y)}px`,
    });
  }

  private dragGroup_(drag: GroupDrag, x: number, y: number): void {
    const { from, parts } = drag;
    const started = performance.now();
    let done: Said;
    if (kindOfGroup(from, parts) === 'units') {
      const found = findPart(from, drag.part);
      const to = this.slotAt_(drag, x, y);
      const key = to ? `${to.rack} ${to.u}` : '';
      if (!to || key === drag.key || !found || !('unit' in found)) return;
      drag.key = key;
      done = moveUnits(from, catalog, parts, to.u - found.unit.u, to.rack);
      if (done.ok) this.say_(`${from.racks.find((n) => n.id === to.rack)?.label}, U${to.u + 1}: free`);
    } else {
      const by = this.dragged_(drag, x, y);
      if (!by) return;
      done = moveItems(from, catalog, parts, { by: [by.x, by.y, by.z] });
      if (done.ok) this.say_(`Moving ${parts.size} parts.`);
    }
    if (done.ok === false) {
      drag.next = undefined;
      this.say_(done.why, true);
    } else drag.next = done.layout;
    this.follow_(drag.next ?? from, started);
  }

  /** How far the pointer took a thing: over its surface, or up and down on a plane that faces the eye */
  private dragged_(drag: ItemDrag | GroupDrag, x: number, y: number): Vector3 | undefined {
    const facing = this.room_.view.camera.getWorldDirection(new Vector3()).setY(0).normalize();
    const plane = new Plane().setFromNormalAndCoplanarPoint(drag.isUp ? facing : new Vector3(0, 1, 0), drag.start);
    const hit = this.room_.ray(x, y).ray.intersectPlane(plane, new Vector3());
    if (!hit) return undefined;
    const by = hit.sub(drag.start);

    return drag.isUp ? by.set(0, by.y, 0) : by;
  }

  private dragItem_(drag: ItemDrag, x: number, y: number): void {
    const by = this.dragged_(drag, x, y);
    if (!by) return;
    by.applyMatrix4(new Matrix4().copy(this.room_.frameOf(drag.part)).invert());
    const started = performance.now();
    const done = nudgeItem(drag.from, drag.part, [Math.round(by.x * 1000) / 1000, Math.round(by.y * 1000) / 1000, Math.round(by.z * 1000) / 1000]);
    if (done.ok === false) return;
    drag.next = done.layout;
    this.follow_(done.layout, started);
  }

  /** Shows a layout of a drag. When the pointer went on before its turn came, only the last one is drawn. */
  private follow_(layout: SiteLayout, started: number, onShown?: () => void): void {
    const edited = performance.now() - started;
    const { drag_: drag } = this;
    this.moves_++;
    const mine = this.moves_;
    void this.draw_(async () => {
      if (mine !== this.moves_ || this.drag_ !== drag) return false;
      const from = performance.now();
      await this.room_.show(layout, new Set(this.staleParts_(layout)));
      this.measured_(from - edited);

      return true;
    }).then((isShown) => {
      if (!isShown) return;
      this.mark_();
      onShown?.();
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
    this.boxMark_.hidden = true;
    this.room_.setContactShading(true);
    if (drag.kind === 'box' && !isClick) {
      const parts = this.inBox_(e);
      this.choose_(e.shiftKey ? [...this.chosen_, ...parts] : parts);
      this.showChosen_(this.chosen_.length > 0 ? `${this.chosen_.length} parts selected.` : 'Nothing in the box.');
      return;
    }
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
    } else if (drag.kind === 'group') {
      if (drag.next) void this.apply_(drag.next, `Moved ${drag.parts.size} parts.`);
      else void this.refresh_();
    } else if (drag.kind === 'item') {
      if (drag.next) this.apply_(drag.next, `Moved ${drag.part}.`);
      else void this.refresh_();
    }
  }

  private cancelDrag_(): void {
    this.boxMark_.hidden = true;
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
    if (e.shiftKey || e.ctrlKey) {
      if (part !== undefined && findPart(this.session_.layout, part)) this.toggle_(part);
      return;
    }
    this.cable_ = part === undefined ? cable : undefined;
    this.selected_ = part !== undefined && findPart(this.session_.layout, part) ? part : undefined;
    this.room_.lightCable(this.cable_);
    this.mark_();
    this.panel_();
  }

  private key_(e: KeyboardEvent): void {
    if (this.play_) return;
    const isTyping = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    const name = e.key.toLowerCase();
    let act: (() => void) | undefined;
    if ((e.ctrlKey || e.metaKey) && (name === 'z' || name === 'y')) act = () => this.step_(name === 'y' || e.shiftKey ? 'redo' : 'undo');
    else if ((e.ctrlKey || e.metaKey) && !isTyping && !this.isFixedSet_ && 'cxvd'.includes(name)) act = this.copyKey_(name);
    else if (!isTyping && !this.isFixedSet_ && e.key === 'Delete') act = () => this.delete_();
    else if (!isTyping && e.key === 'Escape') {
      act = () => {
        if (this.drag_) return this.cancelDrag_();
        this.selected_ = this.cable_ = this.firstPort_ = undefined;
        void this.refresh_();
      };
    } else if (!isTyping && this.group_.size > 0) act = this.groupKey_(e);
    else if (!isTyping && this.selected_ !== undefined) act = this.stepKey_(e, this.selected_);
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }

  private copyKey_(name: string): (() => void) | undefined {
    // Words marked on the page are copied as text, as everywhere
    if ((name === 'c' || name === 'x') && window.getSelection()?.isCollapsed === false) return undefined;
    if (name === 'v') return () => this.paste_(this.kept_());
    if (this.chosen_.length === 0) return undefined;

    if (name === 'x') return () => void (this.copy_() && this.delete_());

    return name === 'c' ? () => void this.copy_() : () => this.duplicate_();
  }

  /** The keys of one part, for all that are selected */
  private groupKey_(e: KeyboardEvent): (() => void) | undefined {
    const step = this.stepOf_(e);
    if (!step) return undefined;
    const { layout } = this.session_;
    const message = `Moved ${this.group_.size} parts.`;
    if (kindOfGroup(layout, this.group_) === 'units') {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];

      return by === undefined ? undefined : () => this.applyGroup_(moveUnits(this.session_.layout, catalog, this.group_, by), message);
    }

    return () => this.applyGroup_(moveItems(this.session_.layout, catalog, this.group_, step), step.turn ? `Turned ${this.group_.size} parts.` : message);
  }

  /** Arrows move along the floor, Page Up and Down in height, [ and ] turn. Shift: ten times; Alt: a tenth. */
  private stepKey_(e: KeyboardEvent, part: PartKey): (() => void) | undefined {
    const found = findPart(this.session_.layout, part);
    if (!found) return undefined;
    if ('unit' in found) {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];

      return by === undefined ? undefined : () => this.place_(part, found.rack.id, found.unit.u + by);
    }
    const step = this.stepOf_(e);
    if (!step) return undefined;

    return () => {
      const by = new Vector3(...step.by).applyMatrix4(new Matrix4().copy(this.room_.frameOf(part)).invert());
      this.edit_(nudgeItem(this.session_.layout, part, [by.x, by.y, by.z], step.turn), `Moved ${part}.`);
    };
  }

  /** What a key asks for, in the axes of the station */
  private stepOf_(e: KeyboardEvent): { readonly by: Vec3; readonly turn: number } | undefined {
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

    const [x, y, z] = direction ?? [0, 0, 0];

    return { by: [x * step, y * step, z * step], turn };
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
