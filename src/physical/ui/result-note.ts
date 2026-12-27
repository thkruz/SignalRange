/**
 * @file result-note - The answer of a menu action, beside the part
 * @description One note for the whole game. It is a live region, stays until the next click and never takes it.
 */

import type { LogLine } from './plant-actions';
import '@app/site3d/interaction/menu.css';

const GAP = 24;
const EDGE = 8;
let note: HTMLDivElement | null = null;
let listeners: AbortController | null = null;

/** Something shown with the note. It goes when the note goes; clicks and keys on it do not close the note. */
export interface NoteCompanion {
  el: HTMLDivElement;
  close(): void;
}
let companion: NoteCompanion | null = null;

function element(): HTMLDivElement {
  if (!note?.isConnected) {
    note = document.createElement('div');
    note.className = 'pp-note';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    document.body.appendChild(note);
  }

  return note;
}

/** Make the live region exist before its first answer, or a screen reader may miss that one */
export function prepareResultNote(): void {
  element();
}

/** Keep a companion with the note now shown. In a modal dialog the note has to be inside it to be seen. */
export function dockToNote(next: NoteCompanion, host: Element): HTMLDivElement {
  companion?.close();
  companion = next;
  const el = element();
  if (el.parentElement !== host) host.appendChild(el);

  return el;
}

function dropCompanion(): void {
  const old = companion;
  companion = null;
  old?.close();
  if (old && note && note.parentElement !== document.body) document.body.appendChild(note);
}

export function showResultNote(line: LogLine, at: { x: number; y: number }): void {
  dropCompanion();
  const el = element();
  const row = (cls: string, text: string): HTMLDivElement => {
    const div = document.createElement('div');
    div.className = cls;
    div.textContent = text;

    return div;
  };
  el.replaceChildren(row('pp-note-head', `${line.verb} · ${line.target}`), row('pp-note-text', line.observation), row('pp-note-cost', `Time used: ${line.cost}`));
  const { offsetWidth: w, offsetHeight: h } = el;
  const left = at.x + GAP + w <= window.innerWidth - EDGE ? at.x + GAP : at.x - GAP - w;
  el.style.left = `${Math.max(EDGE, left)}px`;
  el.style.top = `${Math.max(EDGE, Math.min(at.y - h / 2, window.innerHeight - h - EDGE))}px`;
  listeners?.abort();
  listeners = new AbortController();
  const onCompanion = (ev: Event): boolean => !!companion?.el.contains(ev.target as Node);
  window.addEventListener('pointerdown', (ev) => !onCompanion(ev) && hideResultNote(), { capture: true, signal: listeners.signal });
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape' && companion) {
        // Closes what is on top only, not the close-up under it
        ev.preventDefault();
        ev.stopImmediatePropagation();
        hideResultNote();
      } else if ((ev.key === 'Enter' || ev.key === 'Escape' || ev.key === ' ') && !onCompanion(ev)) {
        hideResultNote();
      }
    },
    { capture: true, signal: listeners.signal }
  );
}

export function hideResultNote(): void {
  listeners?.abort();
  listeners = null;
  dropCompanion();
  note?.replaceChildren();
}
