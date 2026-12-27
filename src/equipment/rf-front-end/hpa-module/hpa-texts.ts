import type { dBm } from '@app/types';
import type { HpaEvent, HpaResetBlockReason, HpaTrip, HpaTripCause } from '@klgs/equipment';
import { dbmToWatts } from '@rftk';

const CAUSES: Record<HpaTripCause, string> = {
  'level-control-off': 'level control off',
  'input-overdrive': 'input overdrive',
  'drive-above-control-range': 'drive above the level control range',
  'level-control-fault': 'level control fault',
};

export const RESET_BLOCKS: Record<HpaResetBlockReason, string> = {
  unpowered: 'HPA power is off',
  'above-trip-level': 'the output is still over the trip point',
};

const formatLevel = (dbm: number) => `${dbm.toFixed(1)} dBm, ${dbmToWatts(dbm as dBm).toFixed(0)} W`;

export const tripCauseText = ({ causes }: HpaTrip): string => causes.map((cause) => CAUSES[cause]).join(', ');

/** The codes behind a cause text, for saves that hold the text */
export function tripCausesOf(text: string): HpaTripCause[] {
  const named = text.split(', ');

  return (Object.keys(CAUSES) as HpaTripCause[]).filter((cause) => named.includes(CAUSES[cause]));
}

export function hpaEventText(event: HpaEvent): string {
  switch (event.code) {
    case 'hpa.high-power-trip':
      return `HPA high power trip at ${formatLevel(event.levelDbm)}. Output off and latched. Cause: ${tripCauseText(event)}`;
    case 'hpa.limiting':
      return `HPA output limiting at the station limit (${formatLevel(event.limitDbm)})`;
    case 'hpa.enabled-after-warmup':
      return 'HPA enabled (warm-up complete)';
  }
}

/** 272000 -> "4:32". Rounds up, so "0:00" is never shown while time is left. */
export function formatWarmupTime(ms: number): string {
  const seconds = Math.ceil(ms / 1000);

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
