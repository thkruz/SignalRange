/**
 * @file faceplate-kit - Shared physical-control markup for the C6 part close-ups (Phase 44, slice 7)
 * @description One small kit every close-up reuses: engraved label plates, push buttons, a guarded
 * breaker, a rocker/selector for equipment modes and a status lens. Pure markup builders: the caller
 * owns the data attributes, the click handling and the cost text. Every control is a real <button>
 * (or a fieldset of them) so it stays keyboard reachable, labelled and testable; the look comes from
 * faceplate.css. Labels are plain text, engraved by CSS (uppercase, inset shadow), never by the markup.
 */

import { escapeHtml } from './plant-ui-helpers';

/** What the control looks like and how careful it is: observation caps are neutral, fixes amber, hazards guarded */
export type FaceTone = 'observe' | 'fix' | 'hazard' | 'meter' | 'port';

export interface FacePush {
  /** Raw attribute string, already escaped (for example `data-verb="inspect"`) */
  attrs: string;
  label: string;
  /** Cost text shown small under the label (already HTML-escaped / entity-formatted) */
  costHtml?: string;
  tone: FaceTone;
  icon?: string;
  /** Full-width control (long label or spare count) */
  wide?: boolean;
  disabled?: boolean;
  /** Extra class names (existing hooks such as pp-act) */
  cls?: string;
}

/** An engraved plate: a legend stamped into the panel */
export function fpPlate(text: string, extraClass = ''): string {
  return `<div class="fp-plate${extraClass ? ` ${extraClass}` : ''}">${escapeHtml(text)}</div>`;
}

/**
 * A momentary push button (caps for observe/fix/meter/port) or a guarded breaker lever (hazard).
 * The label stays in the DOM as text, so tests and screen readers read the same words the player sees.
 */
export function fpPush(c: FacePush): string {
  const cls = ['fp-control', c.tone === 'hazard' ? 'fp-breaker' : 'fp-push', `fp-tone-${c.tone}`];
  if (c.cls) cls.push(c.cls);
  if (c.wide) cls.push('fp-wide');
  const mech = c.tone === 'hazard' ? '<span class="fp-lever" aria-hidden="true"><span class="fp-lever-arm"></span></span>' : '<span class="fp-cap" aria-hidden="true"></span>';

  return `<button type="button" class="${cls.join(' ')}" data-fp-control ${c.attrs}${c.disabled ? ' disabled' : ''}>${mech}${actionIcon(c.icon)}<span class="fp-engrave">${escapeHtml(c.label)}</span>${c.costHtml ? `<span class="fp-cost">${c.costHtml}</span>` : ''}</button>`;
}

const ICONS: Record<string, string> = {
  inspect: 'M2 12Q12 -2 22 12Q12 26 2 12Z M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12',
  feel: 'M7 13V6a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v7V6a1.5 1.5 0 0 1 3 0v6V9a1.5 1.5 0 0 1 3 0v6q0 6-6 6H9L3 13q-1-3 2-2l2 2',
  wiggle: 'M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4M12 4v4m0 8v4',
  multimeter: 'M3 18a10 10 0 1 1 18 0H3ZM12 15l5-7M6 13h1m5-6v1m5 5h1',
  'cable-tester': 'M3 4h7v9H3zM5 8h3M6 13v4q0 4 4 4h4q4 0 4-4v-4m-3-6h6v6h-6ZM17 7V4m2 3V4',
  tighten: 'M14 5a6 6 0 0 0-1 6l-9 7 2 3 9-8a6 6 0 0 0 7-7l-4 4-4-4 3-3Z',
  reseat: 'M4 10h16v5H4zM7 18h10M12 2v5M9 4l3 3 3-3M12 18v4',
  unplug: 'M6 9h12v3a6 6 0 0 1-12 0ZM9 9V3m6 6V3m-3 15v4',
  swap: 'M3 7h17l-4-4m5 14H4l4 4',
  powerCycle: 'M12 2v10M7 5a9 9 0 1 0 10 0',
};
function actionIcon(key?: string): string {
  const path = (key && ICONS[key]) || 'M6 12h12m-5-5 5 5-5 5';
  return `<svg class="pcu-symbol" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

export interface FaceSelectorOption {
  id: string;
  label: string;
  on: boolean;
}

/** A rocker (two positions) or rotary selector (more): the lit position is the current equipment mode */
export function fpSelector(legend: string, options: FaceSelectorOption[], attrName: string): string {
  const kind = options.length === 2 ? 'fp-rocker' : 'fp-rotary';
  const buttons = options
    .map(
      (o) =>
        `<button type="button" class="fp-position${o.on ? ' fp-on' : ''}" ${attrName}="${escapeHtml(o.id)}" aria-pressed="${o.on}"><span class="fp-position-dot" aria-hidden="true"></span><span class="fp-engrave">${escapeHtml(o.label)}</span></button>`
    )
    .join('');

  return `<fieldset class="fp-selector ${kind}"><legend class="fp-plate">${escapeHtml(legend)}</legend><div class="fp-positions">${buttons}</div></fieldset>`;
}
