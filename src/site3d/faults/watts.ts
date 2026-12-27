/**
 * @file watts - What the units in the rooms draw from the mains
 * @description By catalog model, because the KLGS records with these figures carry product names, which stay out of the
 * player's download. A test compares them with the records.
 */
import type { WattsByModel } from './power';

/** The antenna controller while its motors run. It is `acu` in the table below when the antenna stands still. */
export const ANTENNA_MOVING_W = 850;

/**
 * W for each unit. Null: nobody states the draw, which is not the same as 0 W, so the unit is left out of the load of its
 * UPS and the battery lasts longer than it would.
 */
export const WATTS: WattsByModel = {
  gpsdo: 30,
  'ref-switch': null,
  'if-hybrid': 35,
  agc: 275,
  'rx-modem': 75,
  'tx-modem': 40,
  acu: 50,
  'rack-buc': 30,
  'loop-translator': 12,
  'spectrum-analyzer': 225,
  'net-switch': 35.5,
  router: 42,
  monitor: 26,
  'router-lte': null,
  'link-encryptor': null,
  'redundancy-controller': null,
  workstation: null,
  'wall-display': null,
  'sit-stand-desk': null,
  'sit-stand-desk-up': null,
  'desk-phone': null,
  hpa: null,
  'usb-charger': null,
  '@hub': null,
  '@ku-buc': null,
  '@ku-sspa': null,
  '@ku-feed': null,
};
