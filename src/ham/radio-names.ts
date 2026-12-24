/**
 * @file radio-names - The made-up names players read for the radios, by KLGS receiver profile id
 * @description KLGS ids and descriptions name real products: they must never reach the screen.
 */

export const RADIO_NAMES = {
  'rtlsdr-blog-v3': { name: 'USB SDR receiver', short: 'USB SDR' },
  'hackrf-one': { name: 'Kruczek Labs wideband SDR receiver', short: 'Kruczek Labs wideband receiver' },
} as const satisfies Record<string, { name: string; short: string }>;
