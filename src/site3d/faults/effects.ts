/**
 * @file effects - What a variant takes away from the KLGS devices
 * @description KLGS has inputs for a missing GPS antenna, a receive modem without its cable, and units without power. A
 * fault becomes one of those inputs here, by the connector or the unit it is about, and KLGS works out the rest. A fault
 * that KLGS has no input for shows in the room alone, and has no entry here.
 */
import type { CableLink, PartKey, PortRef, SiteLayout } from '../layout/site-layout';
import { splitRef } from '../layout/transform';
import type { Fault, FaultVariant } from './variant';

/** Connectors whose cable KLGS can do without: the GPS antenna of a clock, the line of a receive modem */
const SIMULATED_PORT = /^(?:gpsdo\.[AB]:Antenna input|rx-modem\.[AB]:Receiver [A-D] input)$/u;
/** Units whose power KLGS can take away */
const SIMULATED_POWER = /^(?:gpsdo\.[AB]|hpa\.[AB]|rx-modem\.[AB]|tx-modem\.[1-4]|acu)$/u;

export interface Effects {
  /** Connectors that get nothing any more */
  readonly cut: ReadonlySet<PortRef>;
  /** Units without power */
  readonly dark: ReadonlySet<PartKey>;
}

/** The end of a power cord that the power comes out of cannot tell the simulation anything: the cord may still be live there */
function lostPort(cable: CableLink, fault: Fault): PortRef | undefined {
  if (fault.kind !== 'missing-cable' && fault.kind !== 'wrong-port') return undefined;
  if (cable.kind === 'power') return fault.kind === 'missing-cable' || fault.end === 'to' ? cable.to : undefined;

  return [cable.to, cable.from].find((port) => SIMULATED_PORT.test(port));
}

/** @param layout The station as it normally is */
export function effectsOf(layout: SiteLayout, { faults }: Pick<FaultVariant, 'faults'>): Effects {
  const cut = new Set<PortRef>();
  const dark = new Set<PartKey>();
  const lostCords = new Set<string>();
  for (const fault of faults) {
    if (fault.kind === 'no-power') {
      dark.add(fault.part);
      continue;
    }
    const cable = layout.cables.find((c) => c.id === fault.cable);
    const port = cable && lostPort(cable, fault);
    if (cable && port && cable.kind === 'power') lostCords.add(cable.id);
    else if (port) cut.add(port);
  }
  // A unit with two cords runs on the other one
  for (const id of lostCords) {
    const part = splitRef(layout.cables.find((c) => c.id === id)?.to ?? '').part;
    const cords = layout.cables.filter((c) => c.kind === 'power' && splitRef(c.to).part === part);
    if (cords.every((c) => lostCords.has(c.id))) dark.add(part);
  }

  return { cut, dark };
}

/** Whether the simulation shows this fault too, or only the room does */
export function isSimulated(layout: SiteLayout, fault: Fault): boolean {
  const { cut, dark } = effectsOf(layout, { faults: [fault] });

  return cut.size > 0 || [...dark].some((part) => SIMULATED_POWER.test(part));
}
