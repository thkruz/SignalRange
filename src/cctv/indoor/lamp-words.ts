/**
 * @file lamp-words - The status lamps of a unit in words, so that their color is not the only cue
 */

import type { Lamps } from './unit-behavior';

/** More lamps than this are counted, not named */
const NAMED = 6;

const UNIT_NAMES: Readonly<Record<string, string>> = {
  agc: 'AGC',
  ats: 'Power transfer switch',
  gpsdo: 'GPSDO',
  hpa: 'Amplifier',
  'hpa-power': 'Amplifier power supply',
  pdu: 'PDU',
  'rx-modem': 'Receive modem',
  'tx-modem': 'Transmit modem',
  ups: 'UPS',
};
const SHORT = /\b(buc|lnb|lna|lte|rf)\b/gu;
const sentence = (words: string): string => {
  const said = words.replaceAll(SHORT, (w) => w.toUpperCase());

  return said.charAt(0).toUpperCase() + said.slice(1);
};

/** `rx-modem.2` is "Receive modem 2" */
export function unitName(key: string): string {
  const [id, which] = key.split('.');
  const name = UNIT_NAMES[id] ?? sentence(id.replaceAll('-', ' '));

  return which ? `${name} ${which}` : name;
}

const lampState = (value: Lamps[string]): string => {
  const [color, blink] = String(value || '').split(' ');
  if (!color) return 'off';

  return blink ? `${color}, blinking` : color;
};

/** Empty for a unit without lamps. On a unit with many, a lamp that is not green or off is still named. */
export function lampWords(names: readonly string[], lamps: Lamps): string {
  if (names.length === 0) return '';
  const all = names.map((n) => ({ name: n.replaceAll('_', ' '), state: lampState(lamps[n]) }));
  const say = ({ name, state }: (typeof all)[number]): string => `${name} ${state}`;
  if (all.length <= NAMED) return `Lamps: ${all.map(say).join('; ')}`;
  const lit = all.filter(({ state }) => state !== 'off');
  const off = all.length - lit.length;
  const told = lit.length <= NAMED ? lit : lit.filter(({ state }) => state !== 'green');
  const rest = lit.length - told.length;

  return `Lamps: ${[...told.map(say), ...(rest > 0 ? [`${rest} green`] : []), ...(off > 0 ? [`${off} off`] : [])].join('; ')}`;
}
