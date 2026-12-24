/**
 * @file session - What the level editor does to a layout, without a screen
 * @description Every change goes through the edits of `../layout`; this adds what an editor needs on top: where a dragged
 * unit would go, a save that is identical after moving there and back, what moved since the light was baked, and drafts.
 */

import { placementOf } from '../cables/placement';
import { canConnect } from '../layout/connect';
import { canPlace, type Edit, moveItem, moveUnit, type Slot, swapUnits } from '../layout/edit';
import { type History, record, redo, startHistory, undo } from '../layout/history';
import { layoutText } from '../layout/layout-text';
import { isCableTrouble, type Problem } from '../layout/problems';
import type { CableKind, PartKey, PartsCatalog, PortRef, PortType, SiteLayout, Vec3 } from '../layout/site-layout';
import { findPart, heightOf, portType } from '../layout/transform';
import { cableTrouble, parseLayout } from '../layout/validate';
import { partName, problemText } from './words';

/** What would happen if the dragged unit were let go here */
export type Drop = { readonly fit: 'free' | 'swap'; readonly layout: SiteLayout; readonly other?: PartKey } | { readonly fit: 'refused'; readonly why: string };

export function dropUnit(layout: SiteLayout, catalog: PartsCatalog, part: PartKey, to: Slot): Drop {
  const found = findPart(layout, part);
  if (!found || !('unit' in found)) return { fit: 'refused', why: `${part} is not a rack unit.` };
  const no = (reason: Problem): Drop => ({ fit: 'refused', why: problemText(reason) });
  const fit = canPlace(layout, catalog, found.unit.model, to, part);
  if (fit.fit === 'refused') return no(fit.reason);
  const other = fit.fit === 'replaces' ? fit.parts[0] : undefined;
  if (fit.fit === 'replaces' && fit.parts.length > 1) return no({ code: 'overlap', subject: part, where: to.rack, parts: fit.parts.map((p) => partName(layout, catalog, p)) });
  const edit = other === undefined ? moveUnit(layout, catalog, part, to) : swapUnits(layout, catalog, part, other);
  if (edit.ok === false) return no(edit.reason);

  return { fit: other === undefined ? 'free' : 'swap', layout: edit.layout, other };
}

/** A layout file as it was read from disk. Cables that do not fit are listed with the problems, as elsewhere. */
export function readLayout(text: string, station: string, catalog: PartsCatalog): { ok: true; layout: SiteLayout } | { ok: false; why: string } {
  const no = (why: string) => ({ ok: false as const, why });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return no('it is not a layout file, or it is damaged');
  }
  const head = (value ?? {}) as { version?: unknown; station?: unknown };
  if (typeof head.version !== 'number' || typeof head.station !== 'string') return no('it is not a station layout');
  if (head.version > 1) return no(`it has format ${head.version}, newer than this editor reads`);
  if (head.station !== station) return no(`it is the layout of ${head.station}, not of ${station}`);
  const parsed = parseLayout(value, catalog);
  if (parsed.ok === false) return no(problemText(parsed.problems.find((p) => !isCableTrouble(p)) ?? parsed.problems[0]).replace(/\.$/u, ''));

  return { ok: true, layout: parsed.layout };
}

/** Tenths of a millimeter, so that a step there and back leaves the number as it was */
const round = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Moves a thing by a step measured in the frame of what it stands on, and turns it */
export function nudgeItem(layout: SiteLayout, part: PartKey, by: Vec3, turn = 0): Edit {
  const found = findPart(layout, part);
  if (!found || 'unit' in found) return { ok: false, reason: { code: 'unknown-part', subject: part } };
  const { at, rot } = found.item;

  return moveItem(layout, part, {
    at: [round(at[0] + by[0]), round(at[1] + by[1]), round(at[2] + by[2])],
    rot: turn === 0 ? rot : [rot[0], round((rot[1] + turn + 360) % 360), rot[2]],
  });
}

/** Units of each rack in the order of the file they came from, so a unit moved there and back changes nothing */
export function inFileOrder(file: SiteLayout, layout: SiteLayout): SiteLayout {
  return {
    ...layout,
    racks: layout.racks.map((rack) => {
      const order = new Map(file.racks.find((r) => r.id === rack.id)?.units.map((u, i) => [u.part, i]));
      const units = [...rack.units].sort((a, b) => (order.get(a.part) ?? order.size) - (order.get(b.part) ?? order.size));

      return units.every((u, i) => u === rack.units[i]) ? rack : { ...rack, units };
    }),
  };
}

const POINTS: readonly Vec3[] = [
  [0, 0, 0],
  [0.1, 0, 0],
  [0, 0.1, 0],
];

/** Layouts are never changed in place, and the file and the shown one are asked for again and again */
const places = new WeakMap<SiteLayout, Map<PartKey, string>>();

/** Where each rack unit and each baked thing stands, as text */
function bakedPlaces(layout: SiteLayout, catalog: PartsCatalog): Map<PartKey, string> {
  const known = places.get(layout);
  if (known) return known;
  const placement = placementOf(layout, catalog);
  const parts = [...layout.racks.flatMap((r) => r.units), ...layout.items.filter((i) => i.baked)];

  const found = new Map(parts.map((p) => [p.part, `${p.model} ${POINTS.map((at) => placement.place(p.part, at)?.map(round).join()).join(' ')}`]));
  places.set(layout, found);

  return found;
}

/**
 * The parts whose place no longer agrees with the light pictures of the rooms: baked things that moved or went, and
 * things that are new where the pictures know nothing of them.
 */
export function staleLight(file: SiteLayout, layout: SiteLayout, catalog: PartsCatalog): PartKey[] {
  const [then, now] = [bakedPlaces(file, catalog), bakedPlaces(layout, catalog)];
  const known = new Set([...file.racks.flatMap((r) => r.units), ...file.items].map((p) => p.part));
  const added = layout.items.filter((i) => !known.has(i.part)).map((i) => i.part);

  return [...new Set([...[...then].filter(([part, place]) => now.get(part) !== place).map(([part]) => part), ...[...now.keys()].filter((p) => !then.has(p)), ...added])];
}

const KIND: Partial<Record<PortType['signals'][number], CableKind>> = {
  ethernet: 'lan',
  optical: 'fiber',
  stack: 'stack',
  usb: 'usb',
  audio: 'audio',
  video: 'video',
  dc: 'dc',
  ground: 'ground',
  'mains-120': 'power',
  'mains-230': 'power',
  'mains-208': 'power',
  gps: 'ref',
  'ref-10mhz': 'ref',
  '1pps': 'ref',
  'if-l-band': 'rf',
  'rf-c-band': 'rf',
  rs232: 'control',
  rs422: 'data',
  rs485: 'control',
  'probe-power': 'probe',
};

const kindOf = (a: PortType, b: PortType): CableKind => {
  if (a.connector.startsWith('cpr') && b.connector.startsWith('cpr')) return 'waveguide';
  const signal = a.signals.find((s) => b.signals.includes(s)) ?? a.signals[0];

  return signal ? (KIND[signal] ?? 'data') : 'data';
};

export type Plugged = { readonly ok: true; readonly layout: SiteLayout; readonly id: string; readonly note?: string } | { readonly ok: false; readonly why: string };

export function addCable(layout: SiteLayout, catalog: PartsCatalog, from: PortRef, to: PortRef): Plugged {
  if (from === to) return { ok: false, why: 'A cable needs two different connectors.' };
  const [a, b] = [portType(layout, catalog, from), portType(layout, catalog, to)];
  if (!a || !b) return { ok: false, why: `There is no connector ${a ? to : from}.` };
  const joined = canConnect(a, b);
  if (joined.ok === false) return { ok: false, why: joined.reason };
  let n = 1;
  while (layout.cables.some((c) => c.id === `link-${n}`)) n++;
  const id = `link-${n}`;
  const kind = kindOf(a, b);
  const next: SiteLayout = { ...layout, cables: [...layout.cables, { id, from, to, kind, carries: kind }] };
  const known = new Set(cableTrouble(layout, catalog).map((p) => JSON.stringify(p)));
  const trouble = cableTrouble(next, catalog).find((p) => !known.has(JSON.stringify(p)));
  if (trouble) return { ok: false, why: trouble.code === 'port-full' ? `${trouble.subject} already has its cable.` : problemText(trouble) };

  return { ok: true, layout: next, id, note: joined.note };
}

export const removeCable = (layout: SiteLayout, id: string): SiteLayout => ({ ...layout, cables: layout.cables.filter((c) => c.id !== id) });

/** Where the work in progress is kept */
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const draftKey = (site: string): string => `sr-level-editor:${site}`;

/** The layout being edited, with undo, kept over a page reload as long as the file it started from is the same */
export class EditSession {
  private history_: History<SiteLayout>;
  private fileText_: string;
  /** Set when a kept draft belonged to an older file and was not used */
  readonly isDraftStale: boolean = false;

  constructor(
    readonly site: string,
    private file_: SiteLayout,
    readonly catalog: PartsCatalog,
    private readonly store_?: DraftStore
  ) {
    this.fileText_ = layoutText(file_);
    let start = file_;
    try {
      const kept = JSON.parse(store_?.getItem(draftKey(site)) ?? 'null') as { file: string; text: string } | null;
      if (kept && kept.file === this.fileText_) {
        const parsed = parseLayout(JSON.parse(kept.text), catalog);
        if (parsed.ok) start = parsed.layout;
      } else if (kept) this.isDraftStale = true;
    } catch {
      this.isDraftStale = true;
    }
    this.history_ = startHistory(file_);
    this.history_ = record(this.history_, start);
  }

  get layout(): SiteLayout {
    return this.history_.now;
  }
  get file(): SiteLayout {
    return this.file_;
  }
  get text(): string {
    return layoutText(this.layout);
  }
  get isChanged(): boolean {
    return this.text !== this.fileText_;
  }
  get canUndo(): boolean {
    return this.history_.past.length > 0;
  }
  get canRedo(): boolean {
    return this.history_.future.length > 0;
  }

  apply(next: SiteLayout): void {
    this.history_ = record(this.history_, inFileOrder(this.file_, next));
    this.keep_();
  }
  /** A layout from a file, in the order it has there, so that it saves as the text that was opened */
  openLayout(next: SiteLayout): void {
    this.history_ = record(this.history_, next);
    this.keep_();
  }
  undo(): void {
    this.history_ = undo(this.history_);
    this.keep_();
  }
  redo(): void {
    this.history_ = redo(this.history_);
    this.keep_();
  }
  /** Back to the file; this too can be undone */
  revert(): void {
    this.history_ = record(this.history_, this.file_);
    this.keep_();
  }
  /** The file holds this layout, the one that was sent: work done while it was on its way stays unsaved */
  saved(sent: SiteLayout = this.layout): void {
    this.file_ = sent;
    this.fileText_ = layoutText(sent);
    this.keep_();
  }

  private keep_(): void {
    try {
      if (this.isChanged) this.store_?.setItem(draftKey(this.site), JSON.stringify({ file: this.fileText_, text: this.text }));
      else this.store_?.removeItem(draftKey(this.site));
    } catch {
      // No room in the storage: the work is only lost on a reload
    }
  }

  /** The height in rack units of a part, 1 where the catalog says nothing */
  heightOf(model: string): number {
    return heightOf(this.catalog, model) ?? 1;
  }
}
