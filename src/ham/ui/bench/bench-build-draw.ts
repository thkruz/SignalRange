/**
 * @file bench-build-draw - SVG markup for build mode: the parts drawer, laid cables, their paper tags
 * @description Pure string builders in scene units (no DOM, no state). The scene decides positions and
 * what is open; these draw the props: a drawer in the bench edge, one wire per built coax with its
 * adapters as barrels on the cable end, a paper tag tied at mid-span, and the tag held up close with
 * its type stamps and length ruler.
 *
 * Test ids: ham-bench-drawer, ham-bench-drawer-handle, ham-bench-part-<partId>, ham-bench-cable-<coaxId>,
 * ham-bench-plug-<coaxId>-<side>, ham-bench-tag-<coaxId>, ham-bench-tagcard-<coaxId>,
 * ham-bench-tag-type-<coaxId>-<type>, ham-bench-tag-len-<coaxId>, ham-bench-tag-step-<coaxId>-<down|up>,
 * ham-bench-tag-close-<coaxId>.
 */

import type { BenchBuildConfig } from '../../ham-station-config';
import type { HamDeviceKind } from '../../ham-types';
import type { CoaxTypeId } from '../../rf/feedline';
import { tid } from '../ui-kit';
import { artKeyFor } from './bench-art';
import { cableMid, cablePath, deviceSize, type PortSpot } from './bench-layout';
import { deviceShape } from './bench-shapes';
import { coaxLabel, formatLength, type Rect, rulerFraction } from './bench-wiring';

export const DRAWER_H = 132;
const esc = (s: string): string => s.replace(/[&<>"]/gu, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
const f = (n: number): string => n.toFixed(1);

export interface DrawerPart {
  partId: string;
  label: string;
  left: number;
  kind: HamDeviceKind;
  antennaKind?: string;
}

export const SLOT_W = 168;

/** Where each slot sits in the open drawer (the scene hit-tests drops against the drawer rect, not slots) */
export function slotRect(drawer: Rect, i: number): Rect {
  return { x: drawer.x + 190 + i * (SLOT_W + 12), y: drawer.y + 16, w: SLOT_W, h: drawer.h - 26 };
}

/** The parts drawer along the bench edge. Closed it is a drawer front with a pull; open it shows a slot per part. */
export function drawerSvg(drawer: Rect, parts: readonly DrawerPart[], open: boolean): string {
  const handleId = 'ham-bench-drawer-handle';
  let out = `<g class="bench-drawer${open ? ' is-open' : ''}" id="ham-bench-drawer" data-testid="ham-bench-drawer" data-drawer="1">`;
  out += `<rect class="bench-drawer-body" x="${f(drawer.x)}" y="${f(drawer.y)}" width="${f(drawer.w)}" height="${f(drawer.h)}" rx="6"/>`;
  out += `<rect class="bench-drawer-lip" x="${f(drawer.x)}" y="${f(drawer.y)}" width="${f(drawer.w)}" height="8" rx="3"/>`;
  // The pull: a brass handle with the drawer's label plate
  out +=
    `<g class="bench-drawer-handle" id="${handleId}" data-testid="${handleId}" data-drawer-handle="1" role="button" tabindex="0" aria-expanded="${open}" aria-label="Parts drawer (key A). ${open ? 'Open' : 'Closed'}.">` +
    `<rect class="bench-hit" x="${f(drawer.x + 12)}" y="${f(drawer.y + 14)}" width="160" height="${f(drawer.h - 24)}" rx="6"/>` +
    `<rect class="bench-drawer-plate" x="${f(drawer.x + 22)}" y="${f(drawer.y + 26)}" width="140" height="34" rx="3"/>` +
    `<text class="bench-drawer-title" x="${f(drawer.x + 92)}" y="${f(drawer.y + 48)}" text-anchor="middle">PARTS</text>` +
    `<rect class="bench-drawer-pull" x="${f(drawer.x + 42)}" y="${f(drawer.y + 72)}" width="100" height="14" rx="7"/>` +
    `<text class="bench-drawer-hint" x="${f(drawer.x + 92)}" y="${f(drawer.y + 108)}" text-anchor="middle">${open ? 'click to close' : 'click or press A'}</text>` +
    '</g>';
  if (open) {
    parts.forEach((p, i) => {
      const s = slotRect(drawer, i);
      const id = tid('ham-bench-part', p.partId);
      const empty = p.left <= 0;
      const icon = partIcon(p, { x: s.x + 8, y: s.y + 4, w: 64, h: s.h - 8 });
      out +=
        `<g class="bench-part${empty ? ' is-empty' : ''}" id="${id}" data-testid="${id}" data-part="${esc(p.partId)}" role="button" tabindex="0" aria-disabled="${empty}" aria-label="${esc(`${p.label}, ${p.left} left. Drag onto the bench or press Enter to add.`)}">` +
        `<rect class="bench-part-slot" x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}" rx="5"/>` +
        icon +
        `<text class="bench-part-label" x="${f(s.x + 78)}" y="${f(s.y + 34)}">${esc(shortLabel(p.label, 0))}</text>` +
        `<text class="bench-part-label" x="${f(s.x + 78)}" y="${f(s.y + 52)}">${esc(shortLabel(p.label, 1))}</text>` +
        `<text class="bench-part-count" x="${f(s.x + 78)}" y="${f(s.y + 80)}">${p.left} left</text>` +
        '</g>';
    });
    const hx = slotRect(drawer, parts.length).x;
    if (hx + 150 < drawer.x + drawer.w) {
      out += `<text class="bench-drawer-note" x="${f(hx)}" y="${f(drawer.y + 52)}">Drag from one connector</text><text class="bench-drawer-note" x="${f(hx)}" y="${f(drawer.y + 72)}">to another to lay coax.</text>`;
    }
  }

  return `${out}</g>`;
}

/** Two lines of a part label for a narrow slot */
function shortLabel(label: string, line: 0 | 1): string {
  const words = label.split(' ');
  if (words.length < 2) return line === 0 ? label : '';
  const cut = Math.ceil(words.length / 2);

  return (line === 0 ? words.slice(0, cut) : words.slice(cut)).join(' ');
}

/** A part's picture fitted into a rect: the drawer slot, or the ghost while it is dragged out */
export function partIcon(p: DrawerPart, r: Rect): string {
  if (p.kind === 'coax') return coilSvg(r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h) / 2 - 4);
  const art = artKeyFor(
    { kind: p.kind, antenna: p.antennaKind ? { kind: p.antennaKind } : undefined },
    p.kind === 'antenna' ? [{ id: 'in', label: 'Feed point', family: 'UHF', gender: 'jack', role: 'rf' }] : []
  );
  const [w, h] = deviceSize(p.kind, art);
  const scale = Math.min(r.w / w, r.h / h);
  const box = { id: `drawer-${p.partId}`, kind: p.kind, x: r.x + (r.w - w * scale) / 2, y: r.y + (r.h - h * scale) / 2, w: w * scale, h: h * scale, ...(art ? { art } : {}) };

  return deviceShape(box, { powered: false, passive: true, screenActive: false, adapterSideA: 'left' });
}

/** A coil of coax, the drawer's picture of cable stock and the ghost while a cable is dragged */
export function coilSvg(cx: number, cy: number, r: number): string {
  return (
    `<circle class="bench-coil" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"/>` +
    `<circle class="bench-coil" cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.72)}"/>` +
    `<circle class="bench-coil-core" cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.42)}"/>`
  );
}

const DIR: Record<PortSpot['side'], [number, number]> = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

/** A loose end has no connector edge: it trails away from the other end */
export function looseSpot(deviceId: string, at: { x: number; y: number }, other: { x: number; y: number }): PortSpot {
  const dx = at.x - other.x;
  const dy = at.y - other.y;
  const side: PortSpot['side'] = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';

  return { deviceId, portId: 'loose', x: at.x, y: at.y, side };
}

export interface CableDraw {
  coaxId: string;
  a: PortSpot;
  b: PortSpot;
  /** Adapter label on each end (a barrel is drawn there), null for a bare plug */
  adapters: [string | null, string | null];
  loose: [boolean, boolean];
  selected: boolean;
  lifted: boolean;
}

/** One wire between the two connectors a built coax joins, adapters as barrels, loose plugs grabbable */
export function cableSvg(c: CableDraw, label: string): string {
  const id = tid('ham-bench-cable', c.coaxId);
  const d = cablePath(c.a, c.b);
  let out =
    `<g class="bench-cable${c.selected ? ' is-selected' : ''}${c.lifted ? ' is-lifted' : ''}" id="${id}" data-testid="${id}" data-cable="${esc(c.coaxId)}" aria-label="${esc(label)}">` +
    `<path class="bench-conn-hit" d="${d}"/><path class="bench-cable-line" d="${d}"/>`;
  [c.a, c.b].forEach((s, i) => {
    const [dx, dy] = DIR[s.side];
    const adapter = c.adapters[i];
    if (adapter && !c.loose[i]) {
      // Barrel screwed onto the connector, the cable leaving from its far side
      const bx = s.x + dx * 12;
      const by = s.y + dy * 12;
      const horiz = dx !== 0;
      const w = horiz ? 22 : 13;
      const h = horiz ? 13 : 22;
      out += `<rect class="bench-barrel" x="${f(bx - w / 2)}" y="${f(by - h / 2)}" width="${w}" height="${h}" rx="3"><title>${esc(adapter)}</title></rect>`;
      out += `<line class="bench-barrel-ring" x1="${f(horiz ? bx : bx - 6)}" y1="${f(horiz ? by - 6 : by)}" x2="${f(horiz ? bx : bx + 6)}" y2="${f(horiz ? by + 6 : by)}"/>`;
    }
    if (c.loose[i]) {
      const side = i === 0 ? 'a' : 'b';
      const pid = tid('ham-bench-plug', c.coaxId, side);
      out +=
        `<g class="bench-plug" id="${pid}" data-testid="${pid}" data-plug="${esc(c.coaxId)}:${side}" role="button" tabindex="0" aria-label="${esc(`Loose end of the ${label}${adapter ? ` with ${adapter}` : ''}. Drag it onto a connector.`)}">` +
        `<circle class="bench-port-hit" cx="${f(s.x)}" cy="${f(s.y)}" r="14"/>` +
        (adapter ? `<rect class="bench-barrel" x="${f(s.x - 11)}" y="${f(s.y - 7)}" width="22" height="13" rx="3"/>` : '') +
        `<circle class="bench-plug-nut" cx="${f(s.x)}" cy="${f(s.y)}" r="8"/><circle class="bench-plug-pin" cx="${f(s.x)}" cy="${f(s.y)}" r="2.5"/></g>`;
    }
  });

  return `${out}</g>`;
}

/** Tag text size in scene units; the bench at 1366 x 768 draws about 0.75 px per unit */
const TAG_FONT = 15;

/** The small paper tag tied to the cable at mid-span */
export function tagSvg(coaxId: string, a: PortSpot, b: PortSpot, text: string, loose: boolean, ariaLabel: string): string {
  const mid = cableMid(a, b);
  const w = Math.max(70, text.length * TAG_FONT * 0.56 + 26);
  const h = 28;
  const tx = mid.x - w / 2;
  const ty = mid.y + 16;
  const id = tid('ham-bench-tag', coaxId);

  return (
    `<g class="bench-tag${loose ? ' is-loose' : ''}" id="${id}" data-testid="${id}" data-tag="${esc(coaxId)}" role="button" tabindex="0" aria-label="${esc(ariaLabel)}">` +
    `<line class="bench-tag-string" x1="${f(mid.x)}" y1="${f(mid.y)}" x2="${f(mid.x)}" y2="${f(ty + 4)}"/>` +
    `<path class="bench-tag-paper" d="M${f(tx + 8)},${f(ty)} H${f(tx + w)} V${f(ty + h)} H${f(tx + 8)} L${f(tx)},${f(ty + h / 2)} Z"/>` +
    `<circle class="bench-tag-hole" cx="${f(tx + 9)}" cy="${f(ty + h / 2)}" r="3"/>` +
    `<text class="bench-tag-text" x="${f(tx + 16 + (w - 16) / 2)}" y="${f(ty + h / 2 + 5)}" text-anchor="middle">${esc(text)}</text></g>`
  );
}

export const TAG_CARD_W = 340;
export const TAG_CARD_H = 196;
const RULER_X = 24;
const RULER_W = TAG_CARD_W - 48;
const RULER_Y = 150;

export interface TagCard {
  coaxId: string;
  type: CoaxTypeId;
  lengthM: number;
  types: readonly CoaxTypeId[];
  build: BenchBuildConfig;
  /** Top-left of the card, already kept inside the bench */
  x: number;
  y: number;
  loose: boolean;
}

/** Where a pointer x on the card falls along the ruler, 0..1 */
export function rulerFractionAt(card: { x: number }, px: number): number {
  return (px - (card.x + RULER_X)) / RULER_W;
}

/**
 * The tag held up close: type stamps across the top, the length written large with a nudge either side,
 * and a ruler with the preset marks. Every control is in the drawing; changes apply at once.
 */
export function tagCardSvg(c: TagCard): string {
  const { x, y } = c;
  const id = tid('ham-bench-tagcard', c.coaxId);
  const typeW = (TAG_CARD_W - 48 - (c.types.length - 1) * 8) / c.types.length;
  let out =
    `<g class="bench-tagcard" id="${id}" data-testid="${id}" data-tagcard="${esc(c.coaxId)}" role="group" aria-label="${esc(`Cable tag: ${coaxLabel(c.type)}, ${formatLength(c.lengthM)}. Escape puts it down.`)}">` +
    `<path class="bench-tag-paper bench-tagcard-paper" d="M${f(x + 22)},${f(y)} H${f(x + TAG_CARD_W)} V${f(y + TAG_CARD_H)} H${f(x + 22)} L${f(x)},${f(y + TAG_CARD_H / 2)} Z"/>` +
    `<circle class="bench-tag-hole" cx="${f(x + 18)}" cy="${f(y + TAG_CARD_H / 2)}" r="6"/>` +
    `<text class="bench-tagcard-title" x="${f(x + 34)}" y="${f(y + 24)}">${c.loose ? 'Coax (one end loose)' : 'Coax cable'}</text>`;
  const closeId = tid('ham-bench-tag-close', c.coaxId);
  out +=
    `<g class="bench-tagcard-close" id="${closeId}" data-testid="${closeId}" data-tag-close="${esc(c.coaxId)}" role="button" tabindex="0" aria-label="Put the tag down">` +
    `<circle cx="${f(x + TAG_CARD_W - 18)}" cy="${f(y + 18)}" r="11"/><path d="M${f(x + TAG_CARD_W - 23)},${f(y + 13)} l10,10 m0,-10 l-10,10"/></g>`;
  // Type stamps (a radio group)
  out += `<g role="radiogroup" aria-label="Coax type">`;
  c.types.forEach((t, i) => {
    const tx = x + 34 + i * (typeW + 8);
    const sel = t === c.type;
    const tId = tid('ham-bench-tag-type', c.coaxId, t);
    out +=
      `<g class="bench-tagcard-type${sel ? ' is-on' : ''}" id="${tId}" data-testid="${tId}" data-coax-type="${t}" data-coax="${esc(c.coaxId)}" role="radio" aria-checked="${sel}" tabindex="${sel ? 0 : -1}" aria-label="${esc(coaxLabel(t))}">` +
      `<rect x="${f(tx)}" y="${f(y + 38)}" width="${f(typeW)}" height="30" rx="4"/>` +
      `<text x="${f(tx + typeW / 2)}" y="${f(y + 58)}" text-anchor="middle">${esc(coaxLabel(t))}</text></g>`;
  });
  out += '</g>';
  // Length: nudge down, the value, nudge up, then the ruler (a slider)
  const stops = c.build.limits;
  const lenId = tid('ham-bench-tag-len', c.coaxId);
  const down = tid('ham-bench-tag-step', c.coaxId, 'down');
  const up = tid('ham-bench-tag-step', c.coaxId, 'up');
  const cx = x + TAG_CARD_W / 2 + 10;
  out +=
    `<g class="bench-tagcard-step" id="${down}" data-testid="${down}" data-len-step="-1" data-coax="${esc(c.coaxId)}" aria-hidden="true"><circle cx="${f(cx - 86)}" cy="${f(y + 100)}" r="15"/><text x="${f(cx - 86)}" y="${f(y + 106)}" text-anchor="middle">−</text></g>` +
    `<g class="bench-tagcard-step" id="${up}" data-testid="${up}" data-len-step="1" data-coax="${esc(c.coaxId)}" aria-hidden="true"><circle cx="${f(cx + 86)}" cy="${f(y + 100)}" r="15"/><text x="${f(cx + 86)}" y="${f(y + 106)}" text-anchor="middle">+</text></g>`;
  out +=
    `<g class="bench-tagcard-len" id="${lenId}" data-testid="${lenId}" data-coax="${esc(c.coaxId)}" data-len="1" role="slider" tabindex="0" aria-label="Cable length" ` +
    `aria-valuemin="${stops?.minCoaxM ?? 0.5}" aria-valuemax="${stops?.maxCoaxM ?? 100}" aria-valuenow="${c.lengthM}" aria-valuetext="${esc(formatLength(c.lengthM))}">` +
    `<rect class="bench-tagcard-lenbox" x="${f(cx - 62)}" y="${f(y + 80)}" width="124" height="40" rx="4"/>` +
    `<text class="bench-tagcard-value" x="${f(cx)}" y="${f(y + 110)}" text-anchor="middle">${esc(formatLength(c.lengthM))}</text>` +
    `<rect class="bench-tagcard-ruler-hit" data-ruler="${esc(c.coaxId)}" x="${f(x + RULER_X - 6)}" y="${f(y + RULER_Y - 16)}" width="${f(RULER_W + 12)}" height="44"/>` +
    `<line class="bench-tagcard-ruler" x1="${f(x + RULER_X)}" y1="${f(y + RULER_Y)}" x2="${f(x + RULER_X + RULER_W)}" y2="${f(y + RULER_Y)}"/>`;
  for (const p of c.build.lengthPresetsM ?? []) {
    const px = x + RULER_X + rulerFraction(p, c.build) * RULER_W;
    out += `<line class="bench-tagcard-mark" x1="${f(px)}" y1="${f(y + RULER_Y - 7)}" x2="${f(px)}" y2="${f(y + RULER_Y + 7)}"/><text class="bench-tagcard-marktext" x="${f(px)}" y="${f(y + RULER_Y + 24)}" text-anchor="middle">${p}</text>`;
  }
  const mx = x + RULER_X + rulerFraction(c.lengthM, c.build) * RULER_W;
  out += `<path class="bench-tagcard-pointer" d="M${f(mx)},${f(y + RULER_Y - 3)} l-7,-11 h14 Z"/></g>`;

  return `${out}</g>`;
}
