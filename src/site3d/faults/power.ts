/**
 * @file power - The power of a station's rooms, from the wall to each unit
 * @description Reads the power cables of a layout into a KLGS `PowerFeed`, which works out what still has power through UPS,
 * transfer switches and power strips. Only a station with a power fault gets one.
 */
import { APC_SMT2200RM2U_BATTERY, type Clock, PowerFeed, type PowerFeedInput, type PowerFeedSnapshot, type PowerUnit, type UpsReading } from '@klgs/equipment';
import type { CableLink, PartKey, SiteLayout } from '../layout/site-layout';
import { findPart, splitRef } from '../layout/transform';
import { applyVariant, type Fault } from './variant';

const GENERATOR = '@generator';
/** The layouts say that it takes over about ten seconds after a power cut */
const GENERATOR_START_MS = 10_000;

/** The 230 V model has the same battery size */
const UPS = /^ups(?:-230)?$/u;
const isSwitch = (part: PartKey, model: string | undefined): boolean => model === 'ats' || part === 'room:Transfer switch';

/** Draw of each unit by its catalog model, W, or by its own name where it has no model. Null where nobody states one. */
export type WattsByModel = Readonly<Record<string, number | null>>;

export interface SitePowerSnapshot {
  readonly feed: PowerFeedSnapshot;
  /** Run time at which the utility was lost */
  readonly utilityLostMs: number | null;
}

/** What the screens of the power units show */
export interface PowerReading {
  readonly ups: ReadonlyMap<PartKey, UpsReading>;
  /** Letter of the input in use */
  readonly ats: ReadonlyMap<PartKey, string>;
}

const isPowerCable = ({ kind }: CableLink): boolean => kind === 'power' || kind === 'dc';
const partOf = (ref: string): PartKey => {
  const { part, label } = splitRef(ref);

  // An outlet of the building has a name, and no part that it is on
  return part === 'room' || part === 'ops-room' ? `${part}:${label}` : part;
};
/** A connector by its label. The outlets of the building have none, so there the cable gives the name. */
const portOf = (ref: string, { id }: CableLink): string => (partOf(ref) === ref ? id : (splitRef(ref).label ?? id));
const pointOf = (cable: CableLink): string => (cable.from.startsWith('@') && partOf(cable.from) === cable.from ? cable.from : `${partOf(cable.from)}/${portOf(cable.from, cable)}`);

/** Whether a fault can take power from anything */
export const isPowerFault = (layout: SiteLayout, fault: Fault): boolean =>
  fault.kind === 'no-power' || fault.kind === 'dead-outlet' || layout.cables.some((c) => c.id === fault.cable && isPowerCable(c));

function modelOf(layout: SiteLayout, part: PartKey): string | undefined {
  const found = findPart(layout, part);

  return found && ('unit' in found ? found.unit.model : found.item.model);
}

function unitsOf(layout: SiteLayout, faulted: SiteLayout, watts: WattsByModel): PowerUnit[] {
  const cables = layout.cables.filter(isPowerCable);
  const now = new Map(faulted.cables.map((c) => [c.id, c]));

  return [...new Set(cables.map((c) => partOf(c.to)))].map((id): PowerUnit => {
    const inputs = Object.fromEntries(cables.filter((c) => partOf(c.to) === id).map((c) => [portOf(c.to, c), now.has(c.id) ? pointOf(now.get(c.id) as CableLink) : null] as const));
    const feeds = [...cables, ...faulted.cables.filter(isPowerCable)].filter((c) => partOf(c.from) === id);
    const outlets = [...new Set(feeds.map((c) => portOf(c.from, c)))];
    const model = modelOf(layout, id);
    if (isSwitch(id, model)) return { id, kind: 'ats', inputs, outlets, preferred: Object.keys(inputs)[0] };
    if (model !== undefined && UPS.test(model)) return { id, kind: 'ups', inputs, outlets, battery: APC_SMT2200RM2U_BATTERY };
    if (outlets.length > 0) return { id, kind: 'strip', inputs, outlets };

    return { id, kind: 'load', inputs, watts: watts[model ?? id] ?? 0 };
  });
}

/** The units on a power cable whose draw nobody states. They are in no load, so a UPS that feeds them shows too little. An outlet of the building is no unit. */
export const unknownDraw = (layout: SiteLayout, watts: WattsByModel): PartKey[] =>
  unitsOf(layout, layout, watts)
    .filter(({ id, kind }) => kind === 'load' && !id.includes(':') && (watts[modelOf(layout, id) ?? id] ?? null) === null)
    .map(({ id }) => id);

export class SitePower {
  /** Units without power now */
  readonly dark: ReadonlySet<PartKey>;
  private readonly dark_ = new Set<PartKey>();
  private readonly feed_: PowerFeed;
  private readonly units_: readonly PowerUnit[];
  private readonly live_: Readonly<Record<string, boolean>>;
  /** Units without power that no cable in the layout feeds */
  private readonly unfed_: readonly PartKey[];
  private readonly generatorSwitch_: string | undefined;
  private clockOffsetMs_ = 0;
  private utilityLostMs_: number | null = null;
  private drawNow_: Readonly<Record<PartKey, number>> = {};

  /** @param layout The station as it normally is */
  constructor(
    layout: SiteLayout,
    faults: readonly Fault[],
    private readonly clock_: Clock,
    watts: WattsByModel = {}
  ) {
    this.dark = this.dark_;
    this.units_ = unitsOf(layout, applyVariant(layout, { faults }), watts);
    const names = new Set(this.units_.map(({ id }) => id));
    const supplies = [...new Set(layout.cables.filter(isPowerCable).map((c) => partOf(c.from)))].filter((id) => !names.has(id));
    const off = faults.flatMap((fault) => {
      if (fault.kind === 'dead-outlet') return [fault.port.replace(':', '/')];

      return fault.kind === 'no-power' ? this.units_.filter((u) => u.id === fault.part).flatMap((u) => Object.keys(u.inputs).map((input) => `${u.id}/${input}`)) : [];
    });
    this.live_ = Object.fromEntries(off.map((point) => [point, false]));
    this.unfed_ = faults.flatMap((fault) => (fault.kind === 'no-power' && !names.has(fault.part) ? [fault.part] : []));
    const onGenerator = this.units_.find((u) => u.kind === 'ats' && Object.values(u.inputs).includes(GENERATOR));
    this.generatorSwitch_ = onGenerator?.kind === 'ats' ? `${onGenerator.id}/${onGenerator.preferred}` : undefined;
    this.feed_ = new PowerFeed({ ...clock_, runMs: () => this.runMs_() }, { supplies, units: this.units_ });
    this.step();
  }

  /**
   * Once per step of the simulation. Says whether another set of units has power now.
   * @param drawNow Units that do not draw what the table says, W. A station without such a unit skips it.
   */
  step(drawNow = this.drawNow_): boolean {
    this.drawNow_ = Object.fromEntries(Object.entries(drawNow).filter(([id]) => this.units_.some((unit) => unit.id === id)));
    const events = this.feed_.update(this.input_());
    if (this.generatorSwitch_ !== undefined) this.utilityLostMs_ = this.feed_.isLive(this.generatorSwitch_) ? null : (this.utilityLostMs_ ?? this.runMs_());
    if (events.length === 0 && this.dark_.size > 0) return false;
    const before = [...this.dark_].join();
    this.dark_.clear();
    for (const part of this.unfed_) this.dark_.add(part);
    for (const { id } of this.units_) if (!this.feed_.isPowered(id)) this.dark_.add(id);

    return [...this.dark_].join() !== before;
  }

  reading(): PowerReading {
    const ups = this.units_.filter((u) => u.kind === 'ups').map(({ id }) => [id, this.feed_.ups(id)] as const);
    const ats = this.units_.flatMap((u) => (u.kind === 'ats' ? [[u.id, 'AB'[Object.keys(u.inputs).indexOf(this.feed_.activeInput(u.id))]] as const] : []));

    return { ups: new Map(ups), ats: new Map(ats) };
  }

  snapshot(): SitePowerSnapshot {
    return { feed: this.feed_.snapshot(), utilityLostMs: this.utilityLostMs_ };
  }

  /** The batteries and switches go on from where they were, whatever the run time is now */
  restore({ feed, utilityLostMs }: SitePowerSnapshot): void {
    this.clockOffsetMs_ = (feed.lastRunMs ?? 0) - this.clock_.runMs();
    this.utilityLostMs_ = utilityLostMs;
    this.feed_.restore(feed);
    this.dark_.clear();
    this.step();
  }

  private input_(): PowerFeedInput {
    if (this.generatorSwitch_ === undefined) return { live: this.live_, watts: this.drawNow_ };
    const isRunning = this.utilityLostMs_ !== null && this.runMs_() - this.utilityLostMs_ >= GENERATOR_START_MS;

    return { live: { ...this.live_, [GENERATOR]: isRunning }, watts: this.drawNow_ };
  }

  private runMs_(): number {
    return this.clock_.runMs() + this.clockOffsetMs_;
  }
}
