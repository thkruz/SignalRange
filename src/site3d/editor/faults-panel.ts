/**
 * @file faults-panel - The part of the editor's panel for deliberate faults
 * @description Makes, opens and saves a variant (see faults/variant) and adds faults to it by the selected cable or part.
 * The layout is only read here. The faults have a list of their own, apart from the problems of the station.
 */
import { cableName } from '../cables/cable-names';
import type { Signals } from '../faults/cable-signal';
import { effectOf, type FaultEffect } from '../faults/effects';
import { applyVariant, type Fault, type FaultVariant, otherPorts, outletsOf, readVariant, whyNotFault } from '../faults/variant';
import { VARIANT_FILES } from '../faults/variant-files';
import type { PartKey, PartsCatalog, SiteLayout } from '../layout/site-layout';
import { splitRef } from '../layout/transform';
import { button, el, section } from './dom';
import { portEffectWords } from './port-effect';
import { partName } from './words';

export interface FaultsHost {
  layout(): SiteLayout;
  chosenPart(): PartKey | undefined;
  chosenCable(): string | undefined;
  /** Goes to the place of a fault, which `words` describe */
  show(fault: Fault, words: string): void;
  say(message: string, isBad?: boolean): void;
  redraw(): void;
}

const VARIANT_PATH = '/__site3d/variant/';
/** Walls and what is outside have no power of their own to lose */
const isUnit = (layout: SiteLayout, part: PartKey): boolean => layout.racks.some((r) => r.units.some((u) => u.part === part)) || layout.items.some((i) => i.part === part);

export const idOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60)
    .replace(/-+$/u, '');

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** What a person sees of a fault. A variant from an older version can hold one that does nothing now. */
function effectWords(layout: SiteLayout, catalog: PartsCatalog, effect: FaultEffect | undefined): string {
  if (effect === undefined) return 'Has no effect in this version';
  if (effect.kind === 'simulated') return 'Room and simulation';
  if (effect.kind === 'other-cord') return 'The other power cord still feeds this unit';
  const sentences = (
    [
      [effect.dark, 'is dark', 'are dark'],
      [effect.noPicture, 'shows "No signal"', 'show "No signal"'],
    ] as const
  ).flatMap(([parts, one, more]) => (parts.length > 0 ? [`${listed(parts.map((part) => partName(layout, catalog, part)))} ${parts.length > 1 ? more : one}.`] : []));

  return sentences.join(' ');
}

export class FaultsPanel {
  private files_: Readonly<Record<string, unknown>> = VARIANT_FILES;
  /** The file that is open. A new variant has none until it is saved. */
  private id_: string | undefined;
  private name_ = '';
  private faults_: readonly Fault[] = [];
  private isOpen_ = false;
  private isChanged_ = false;
  private isSaving_ = false;
  private signals_: Signals | undefined;

  constructor(
    private readonly host_: FaultsHost,
    private readonly catalog_: PartsCatalog
  ) {}

  /** The files as they are now, where the server offers them. The page may be older. */
  async load(): Promise<void> {
    try {
      const response = await fetch(VARIANT_PATH, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) this.files_ = await response.json();
    } catch {
      // No such server: the variants that the page was built with
    }
  }

  /** What a test run has to have, if a variant is open. `station` is the one whose mission is played. */
  variantFor(station: string): FaultVariant | undefined {
    return this.isOpen_ ? { version: 1, name: this.name_, station, faults: this.faults_ } : undefined;
  }

  /** What the test run has on the cables now. The panel shows it when it is drawn again. */
  measured(signals: Signals): void {
    this.signals_ = signals;
  }

  /** Why the open variant cannot be played or saved with the present layout, or undefined */
  trouble(): string | undefined {
    if (!this.isOpen_) return undefined;

    return this.faults_.flatMap((fault) => this.whyNot_(fault) ?? [])[0];
  }

  panel(): HTMLElement {
    const made = section(`Deliberate faults${this.isOpen_ ? ` (${this.faults_.length})` : ''}`, ...(this.isOpen_ ? this.open_() : this.closed_()));
    made.dataset.section = 'faults';

    return made;
  }

  private own_(): [string, FaultVariant][] {
    const { station } = this.host_.layout();

    return Object.entries(this.files_).flatMap(([id, file]) => {
      const variant = readVariant(file);

      return variant?.station === station ? [[id, variant] as [string, FaultVariant]] : [];
    });
  }

  private closed_(): HTMLElement[] {
    const list = el('select', { ariaLabel: 'Fault variant to open' }, el('option', { textContent: 'Open a variant ...', value: '' }));
    for (const [id, { name }] of this.own_()) list.append(el('option', { value: id, textContent: name }));
    list.onchange = () => {
      const variant = readVariant(this.files_[list.value]);
      if (variant) this.set_(list.value, variant.name, variant.faults);
    };

    return [
      el('small', { textContent: 'A variant puts faults on top of this station for a mission. The station itself does not change.' }),
      el(
        'p',
        {},
        list,
        ' ',
        button('New variant', () => this.set_(undefined, '', []))
      ),
    ];
  }

  private set_(id: string | undefined, name: string, faults: readonly Fault[]): void {
    Object.assign(this, { id_: id, name_: name, faults_: faults, isOpen_: true, isChanged_: false });
    this.host_.redraw();
  }

  private open_(): HTMLElement[] {
    const name = el('input', { ariaLabel: 'Variant name', placeholder: 'Name of the variant', maxLength: 60, value: this.name_ });
    name.oninput = () => {
      this.name_ = name.value;
      this.isChanged_ = true;
    };
    const rows = this.faults_.map((fault, i) => {
      const why = this.whyNot_(fault);
      const others = this.valid_().filter((other) => other !== fault);
      const effect = effectOf(this.host_.layout(), fault, others);

      return el(
        'li',
        { className: why === undefined ? '' : 'is-error' },
        button(this.words_(fault), () => this.host_.show(fault, this.words_(fault))),
        button('Remove fault', () => this.change_(this.faults_.filter((_, at) => at !== i))),
        el('small', { textContent: why ?? effectWords(this.host_.layout(), this.catalog_, effect) }),
        ...(why === undefined && effect !== undefined && fault.kind === 'wrong-port' ? [el('p', { textContent: portEffectWords(this.host_.layout(), fault, this.signals_) })] : [])
      );
    });
    const close = (): void => {
      if (this.isChanged_ && !window.confirm('Close this variant without saving it?')) return;
      this.isOpen_ = false;
      this.host_.redraw();
    };

    return [
      el(
        'p',
        {},
        name,
        ' ',
        button('Save variant', () => void this.save_(), { disabled: this.isSaving_ }),
        button('Close variant', close)
      ),
      rows.length > 0 ? el('ul', { className: 'level-editor-faults' }, ...rows) : el('p', { textContent: 'No faults yet.' }),
      ...this.adding_(),
    ];
  }

  private valid_(): Fault[] {
    return this.faults_.filter((fault) => this.whyNot_(fault) === undefined);
  }

  /** What can be done to the selected cable or part. Only faults that have an effect are offered. */
  private adding_(): HTMLElement[] {
    const layout = this.host_.layout();
    const now = applyVariant(layout, { faults: this.faults_ });
    const id = this.host_.chosenCable();
    const cable = now.cables.find((c) => c.id === id);
    const part = this.host_.chosenPart();
    const present = this.valid_();
    const hasEffect = (fault: Fault): boolean => effectOf(layout, fault, present) !== undefined;
    const made: HTMLElement[] = [];
    if (cable && !this.faults_.some((f) => f.kind === 'wrong-port' && f.cable === id)) {
      if (hasEffect({ kind: 'missing-cable', cable: cable.id })) made.push(button('Take this cable away', () => this.add_({ kind: 'missing-cable', cable: cable.id })));
      const ports = (['from', 'to'] as const)
        .flatMap((end) => otherPorts(now, this.catalog_, cable, end).map((port) => ({ end, port })))
        .filter(({ end, port }) => hasEffect({ kind: 'wrong-port', cable: cable.id, end, port }));
      if (ports.length > 0) {
        const list = el('select', { ariaLabel: 'Wrong port for the plug' }, el('option', { textContent: 'Put a plug in the wrong port ...', value: '' }));
        for (const { end, port } of ports) list.append(el('option', { value: `${end} ${port}`, textContent: `${cable[end]} to ${splitRef(port).label ?? port}` }));
        list.onchange = () => {
          const [end, ...port] = list.value.split(' ');
          if (end === 'from' || end === 'to') this.add_({ kind: 'wrong-port', cable: cable.id, end, port: port.join(' ') });
        };
        made.push(list);
      }
    }
    if (part !== undefined && isUnit(layout, part) && !this.faults_.some((f) => f.kind === 'no-power' && f.part === part) && hasEffect({ kind: 'no-power', part }))
      made.push(button('Take the power from this part', () => this.add_({ kind: 'no-power', part })));
    const outlets =
      part === undefined
        ? []
        : outletsOf(now, part).filter((port) => !this.faults_.some((f) => f.kind === 'dead-outlet' && f.port === port) && hasEffect({ kind: 'dead-outlet', port }));
    if (outlets.length > 0) {
      const list = el('select', { ariaLabel: 'Dead outlet' }, el('option', { textContent: 'Make an outlet dead ...', value: '' }));
      for (const port of outlets) list.append(el('option', { value: port, textContent: splitRef(port).label ?? port }));
      list.onchange = () => {
        if (list.value) this.add_({ kind: 'dead-outlet', port: list.value });
      };
      made.push(list);
    }

    if (made.length > 0) return made;

    return [el('small', { textContent: id === undefined && part === undefined ? 'Select a cable or a part to add a fault to it.' : 'There is no fault to add here.' })];
  }

  private add_(fault: Fault): void {
    const why = whyNotFault(applyVariant(this.host_.layout(), { faults: this.faults_ }), this.catalog_, fault);
    if (why !== undefined) return this.host_.say(why, true);
    this.host_.say(`Fault added: ${this.words_(fault)}.`);
    this.change_([...this.faults_, fault]);
  }

  private change_(faults: readonly Fault[]): void {
    this.faults_ = faults;
    this.isChanged_ = true;
    this.host_.redraw();
  }

  /** Against the layout with the other faults in it, so that two plugs do not end in one connector */
  private whyNot_(fault: Fault): string | undefined {
    return whyNotFault(applyVariant(this.host_.layout(), { faults: this.faults_.filter((f) => f !== fault) }), this.catalog_, fault);
  }

  private words_(fault: Fault): string {
    const layout = this.host_.layout();
    if (fault.kind === 'no-power') return `No power: ${partName(layout, this.catalog_, fault.part)}`;
    if (fault.kind === 'dead-outlet') return `Dead outlet: ${partName(layout, this.catalog_, splitRef(fault.port).part)}, ${splitRef(fault.port).label}`;
    const named = cableName(layout, this.catalog_, fault.cable);
    const cable = named ? `${named.name}, ${named.from} to ${named.to}` : fault.cable;

    return fault.kind === 'missing-cable' ? `Missing cable: ${cable}` : `Wrong port: ${cable}. The plug is in ${splitRef(fault.port).label ?? fault.port}`;
  }

  private async save_(): Promise<void> {
    const name = this.name_.trim();
    const id = this.id_ ?? idOf(name);
    const why = name === '' || id === '' ? 'Give the variant a name first.' : this.faults_.length === 0 ? 'Add a fault first.' : this.trouble();
    if (why !== undefined) return this.host_.say(why, true);
    this.isSaving_ = true;
    this.host_.redraw();
    const variant: FaultVariant = { version: 1, name, station: this.host_.layout().station, faults: this.faults_ };
    const failure = await this.send_(id, variant);
    this.isSaving_ = false;
    if (failure === undefined) {
      this.files_ = { ...this.files_, [id]: variant };
      Object.assign(this, { id_: id, name_: name, isChanged_: this.faults_ !== variant.faults });
      this.host_.say(`Saved as src/site3d/layout/variants/${id}.json.`);
    } else this.host_.say(`The variant was not saved: ${failure}. It is still open here.`, true);
    this.host_.redraw();
  }

  /** Why the file was not written, or undefined */
  private async send_(id: string, variant: FaultVariant): Promise<string | undefined> {
    try {
      const response = await fetch(`${VARIANT_PATH}${id}${this.id_ === undefined ? '?new' : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(variant),
        signal: AbortSignal.timeout(60_000),
      });
      const answer = (await response.json().catch(() => undefined)) as { file?: string; error?: string } | undefined;

      return response.ok && answer?.file ? undefined : (answer?.error ?? `this server cannot save (${response.status})`);
    } catch {
      return 'the server did not answer';
    }
  }
}
