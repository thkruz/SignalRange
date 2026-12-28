/**
 * @file worksheet-match - Match field of a worksheet, answered with job tags from the bench
 * @description Parts that stand for a bench device show their current tag (or a prompt to click the
 * part on the bench); the rest (symbols, sites, services) keep a dropdown. The value read on submit is
 * the same `{ part: job }` record the old dropdowns produced, so grading is unchanged.
 * Test ids: ham-ws-<id>-<field> (fieldset), ham-ws-<id>-<field>-<part> (the row's tag text or select).
 */

import type { Worksheet, WorksheetField } from '../../ham-station-config';
import type { HamStationManager } from '../../ham-station-manager';
import { acceptedJob, jobTags, mapFieldParts } from '../bench/job-tags';
import { h, labelled, select, tid } from '../ui-kit';
import { field } from './paper';

export const NOT_TAGGED = 'not tagged yet, click it on the bench';
/** A click on the laptop opens its program on the 3D bench */
const LAPTOP_NOT_TAGGED = 'not tagged yet, right-click it on the bench';

export function buildMatchField(
  m: HamStationManager,
  ws: Worksheet,
  f: WorksheetField,
  reads: Map<string, () => string | number | Record<string, string>>,
  shows?: Map<string, () => void>
): HTMLElement {
  const base = tid('ham-ws', ws.id, f.id);
  const keys = typeof f.answer === 'object' ? Object.keys(f.answer) : [];
  const onBench = mapFieldParts(f, m.devices());
  const askFor = (part: string): string => (m.config.bench3d && m.device(onBench.get(part) ?? '')?.kind === 'laptop' ? LAPTOP_NOT_TAGGED : NOT_TAGGED);
  const selects = new Map<string, HTMLSelectElement>();
  const tagEls = new Map<string, HTMLElement>();
  const wrap = h('fieldset', { class: 'hl-field hl-match', 'data-testid': base }, h('legend', { class: 'hl-label', text: f.label }));
  for (const k of keys) {
    if (onBench.has(k)) {
      const val = h('span', { class: 'hl-tag', 'data-testid': tid(base, k), 'data-tagged': 'false', text: askFor(k) });
      tagEls.set(k, val);
      wrap.append(h('div', { class: 'hl-match-row' }, h('span', { class: 'hl-part', text: k }), val));
    } else {
      const s = select(tid(base, k), `${f.label}: ${k}`, [{ value: '', label: 'Choose...' }, ...(f.options ?? []).map((o) => ({ value: o, label: o }))], '');
      s.className = 'hl-input';
      selects.set(k, s);
      wrap.append(field(labelled(s.id, k, s)));
    }
  }
  let seen = false;
  const jobOf = (part: string): string | undefined => jobTags.get(m, ws.id, f.id, part) ?? acceptedJob(m, ws.id, f.id, part);
  const refresh = (): void => {
    for (const [k, el] of tagEls) {
      const job = jobOf(k);
      el.textContent = job ?? askFor(k);
      el.setAttribute('data-tagged', String(Boolean(job)));
    }
    if (wrap.isConnected) seen = true;
    else if (seen) unsubscribe();
  };
  const unsubscribe = tagEls.size > 0 ? jobTags.subscribe(refresh) : (): void => undefined;
  refresh();
  shows?.set(f.id, () => {
    refresh();
    for (const [part, s] of selects) s.value = acceptedJob(m, ws.id, f.id, part) ?? s.value;
  });
  reads.set(f.id, () => Object.fromEntries(keys.map((k) => [k, onBench.has(k) ? (jobOf(k) ?? '') : (selects.get(k)?.value ?? '')])));

  return wrap;
}
