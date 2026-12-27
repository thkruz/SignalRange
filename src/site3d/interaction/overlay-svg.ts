/**
 * @file overlay-svg - SVG string helpers for the image-relative overlays
 * @description Overlays use a viewBox of 1000 x (1000 / aspect) so coordinates
 * stay in the 0..1 image space of the data file and scale with the picture.
 */

import { polygonCentre } from './projection';

/** A shape in the 0..1 space of the picture */
export type OverlayShape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'path'; points: Array<[number, number]>; width: number }
  | { kind: 'poly'; points: Array<[number, number]> };

export function escapeHtml(text: string): string {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');
}

export const VIEW_W = 1000;

export function viewHeight(aspect: number): number {
  return VIEW_W / aspect;
}

export function svgOpen(aspect: number, extraClass = ''): string {
  return `<svg class="${extraClass}" viewBox="0 0 ${VIEW_W} ${viewHeight(aspect).toFixed(1)}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">`;
}

const f = (n: number): string => n.toFixed(1);

/** One shape as an SVG element string; `cls` is the rect class, `pathCls` the polyline class */
export function shapeSvg(shape: OverlayShape, aspect: number, cls: string, pathCls: string): string {
  const h = viewHeight(aspect);
  if (shape.kind === 'rect') {
    return `<rect class="${cls}" x="${f(shape.x * VIEW_W)}" y="${f(shape.y * h)}" width="${f(shape.w * VIEW_W)}" height="${f(shape.h * h)}" rx="4"/>`;
  }
  const points = shape.points.map(([x, y]) => `${f(x * VIEW_W)},${f(y * h)}`).join(' ');
  if (shape.kind === 'poly') {
    return `<polygon class="${cls}" points="${points}"/>`;
  }

  return `<polyline class="${pathCls}" points="${points}" stroke-width="${f(shape.width * VIEW_W)}"/>`;
}

/** Centre of a shape in view units */
export function shapeCentre(shape: OverlayShape, aspect: number): [number, number] {
  const h = viewHeight(aspect);
  if (shape.kind === 'rect') {
    return [(shape.x + shape.w / 2) * VIEW_W, (shape.y + shape.h / 2) * h];
  }
  if (shape.kind === 'poly') {
    const [x, y] = polygonCentre(shape.points);

    return [x * VIEW_W, y * h];
  }
  const mid = shape.points[Math.floor(shape.points.length / 2)];

  return [mid[0] * VIEW_W, mid[1] * h];
}

/** Point at fraction t (0..1) of the polyline's length, in 0..1 image space */
export function pointAlong(points: Array<[number, number]>, t: number): [number, number] {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    lengths.push(d);
    total += d;
  }
  let remaining = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i] || i === lengths.length - 1) {
      const k = lengths[i] === 0 ? 0 : Math.min(remaining / lengths[i], 1);

      return [points[i][0] + (points[i + 1][0] - points[i][0]) * k, points[i][1] + (points[i + 1][1] - points[i][1]) * k];
    }
    remaining -= lengths[i];
  }

  return points[0];
}

/** What makes an overlay node the same thing in the next picture */
const keyOf = (el: Element): string => `${el.tagName}|${el.getAttribute('data-hotspot') ?? el.getAttribute('data-sel') ?? el.getAttribute('data-for') ?? ''}`;

/**
 * Make `el` match `markup` (one element) by changing attributes in place. The overlay of a moving camera is redrawn many
 * times a second: replacing nodes would drop keyboard focus and swallow a click that is under way.
 */
export function morphInto(el: Element, markup: string): void {
  const template = document.createElement('template');
  template.innerHTML = markup;
  const next = template.content.firstElementChild;
  if (next) {
    morph(el, next);
  }
}

function morph(old: Element, next: Element): void {
  for (const { name } of [...old.attributes]) {
    if (!next.hasAttribute(name)) old.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) {
    if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  }
  if (next.children.length === 0 && old.children.length === 0) {
    if (old.textContent !== next.textContent) old.textContent = next.textContent;

    return;
  }
  const wanted = [...next.children];
  wanted.forEach((child, i) => {
    const now = old.children[i];
    if (now && keyOf(now) === keyOf(child)) {
      morph(now, child);
    } else if (now) {
      now.replaceWith(child);
    } else {
      old.append(child);
    }
  });
  while (old.children.length > wanted.length) {
    old.lastElementChild?.remove();
  }
}
