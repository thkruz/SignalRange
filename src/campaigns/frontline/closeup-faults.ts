/**
 * @file closeup-faults - Which faults of a Frontline part show on its close-up
 * @description Each rule says when a fault is physically present and what is called out once it is found.
 * The 3D view draws the fault and places the callout.
 */

import type { CloseupDef, CloseupFault, CloseupId } from '@app/physical/ui/site-types';

const connector = (id: string, closeup: CloseupId, target: string, fault: 'corrosion' | 'moisture', text: string): CloseupFault => ({
  id,
  closeup,
  present: { type: 'connector', target, fault, min: 0.2 },
  callout: { fact: fault, text },
});

const DAMAGE_TEXT = { nick: 'Cut through the jacket', pinch: 'Jacket pinched flat', crush: 'Jacket crushed flat' };

export const CLOSEUP_FAULTS: CloseupFault[] = [
  connector('router-corrosion', 'router', 'skylink-cable:router', 'corrosion', 'Dull crust at the pin edges'),
  connector('router-moisture', 'router', 'skylink-cable:router', 'moisture', 'Beads of water around the plug'),
  connector('modem-corrosion', 'modem', 'vsat-ifl:modem', 'corrosion', 'Crusty deposit on the F connector'),
  connector('modem-moisture', 'modem', 'vsat-ifl:modem', 'moisture', 'Water beaded on the F connector'),
  connector('skylink-dish-corrosion', 'skylink-dish', 'skylink-cable:dish', 'corrosion', 'Speckled crust on the collar and thread'),
  connector('skylink-dish-moisture', 'skylink-dish', 'skylink-cable:dish', 'moisture', 'Water beaded on the collar'),
  connector('lnb-corrosion', 'lnb', 'vsat-ifl:lnb', 'corrosion', 'Crust on the connector under the boot'),
  connector('lnb-moisture', 'lnb', 'vsat-ifl:lnb', 'moisture', 'Water pooled at the boot'),
  {
    id: 'flap-in-moisture',
    closeup: 'flap-in',
    present: { type: 'cable', targets: ['skylink-cable', 'vsat-ifl'], kinds: ['water'] },
    callout: { fact: 'damage', text: 'Damp track along the jacket' },
  },
  {
    id: 'skylink-cable-damage',
    closeup: 'skylink-cable',
    present: { type: 'cable', targets: ['skylink-cable'], kinds: ['nick', 'pinch', 'crush'] },
    callout: { fact: 'damage', text: DAMAGE_TEXT },
  },
  {
    id: 'vsat-ifl-damage',
    closeup: 'vsat-ifl',
    present: { type: 'cable', targets: ['vsat-ifl'], kinds: ['nick', 'pinch', 'crush'] },
    callout: { fact: 'damage', text: DAMAGE_TEXT },
  },
  {
    id: 'skylink-dish-snow',
    closeup: 'skylink-dish',
    present: { type: 'part-fault', target: 'skylink-dish', fault: 'snow' },
    callout: { fact: 'snow', text: 'Snow packed on the panel' },
  },
  {
    id: 'skylink-dish-net',
    closeup: 'skylink-dish',
    present: { type: 'part-fault', target: 'skylink-dish', fault: 'net' },
    callout: { fact: 'net', text: 'Net snagged across the panel' },
  },
  {
    id: 'vsat-dish-snow',
    closeup: 'vsat-dish',
    present: { type: 'part-fault', target: 'vsat-dish', fault: 'snow' },
    callout: { fact: 'snow', text: 'Snow packed in the dish' },
  },
  {
    id: 'modem-leds-off',
    closeup: 'modem',
    present: { type: 'unlit', target: 'vsat-modem' },
  },
  {
    id: 'power-station-leds-off',
    closeup: 'power-station',
    present: { type: 'unlit', target: 'power-station' },
  },
];

/** Forward site */
const fwdConnector = (name: string, closeup: CloseupId, target: string, fault: 'corrosion' | 'moisture', text: string, onlyOn?: 'eurosat'): CloseupFault => ({
  ...connector(`fwd-${name}`, closeup, target, fault, text),
  ...(onlyOn ? { onlyOn } : {}),
});

/**
 * No leds-off rule for the power station and no flap rule (no tent) at the forward site. The modem rules exist only with the EuroSat modem fitted.
 */
export const FORWARD_CLOSEUP_FAULTS: CloseupFault[] = [
  fwdConnector('router-corrosion', 'router', 'skylink-cable:router', 'corrosion', 'Dull crust at the pin edges'),
  fwdConnector('router-moisture', 'router', 'skylink-cable:router', 'moisture', 'Beads of water around the plug'),
  fwdConnector('modem-corrosion', 'router', 'vsat-ifl:modem', 'corrosion', 'Crusty deposit on the F connector', 'eurosat'),
  fwdConnector('modem-moisture', 'router', 'vsat-ifl:modem', 'moisture', 'Water beaded on the F connector', 'eurosat'),
  {
    id: 'fwd-modem-leds-off',
    closeup: 'router',
    present: { type: 'unlit', target: 'vsat-modem' },
    onlyOn: 'eurosat',
  },
  fwdConnector('dish-collar-corrosion', 'skylink-dish', 'skylink-cable:dish', 'corrosion', 'Speckled crust on the collar and thread'),
  fwdConnector('dish-collar-moisture', 'skylink-dish', 'skylink-cable:dish', 'moisture', 'Water beaded on the collar'),
  fwdConnector('lnb-corrosion', 'lnb', 'vsat-ifl:lnb', 'corrosion', 'Crust on the connector under the boot'),
  fwdConnector('lnb-moisture', 'lnb', 'vsat-ifl:lnb', 'moisture', 'Water pooled at the boot'),
  {
    id: 'fwd-skylink-cable-damage',
    closeup: 'skylink-cable',
    present: { type: 'cable', targets: ['skylink-cable'], kinds: ['nick', 'pinch', 'crush'] },
    callout: { fact: 'damage', text: DAMAGE_TEXT },
  },
  {
    id: 'fwd-vsat-ifl-damage',
    closeup: 'vsat-ifl',
    present: { type: 'cable', targets: ['vsat-ifl'], kinds: ['nick', 'pinch', 'crush'] },
    callout: { fact: 'damage', text: DAMAGE_TEXT },
  },
  {
    id: 'fwd-skylink-dish-snow',
    closeup: 'skylink-dish',
    present: { type: 'part-fault', target: 'skylink-dish', fault: 'snow' },
    callout: { fact: 'snow', text: 'Snow packed on the panel' },
  },
  {
    id: 'fwd-skylink-dish-net',
    closeup: 'skylink-dish',
    present: { type: 'part-fault', target: 'skylink-dish', fault: 'net' },
    callout: { fact: 'net', text: 'Net snagged across the panel' },
  },
  {
    id: 'fwd-vsat-dish-snow',
    closeup: 'vsat-dish',
    present: { type: 'part-fault', target: 'vsat-dish', fault: 'snow' },
    callout: { fact: 'snow', text: 'Snow packed in the dish' },
  },
];

/** The rules of one close-up */
export const faultsFor = (def: Pick<CloseupDef, 'id' | 'forward' | 'eurosat'>): CloseupFault[] =>
  (def.forward ? FORWARD_CLOSEUP_FAULTS : CLOSEUP_FAULTS).filter((f) => f.closeup === def.id && (!f.onlyOn || def.eurosat));
