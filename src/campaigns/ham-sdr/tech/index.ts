/**
 * @file index - Campaign 3 (ham-sdr) Technician scenarios in play order
 */
import type { ScenarioData } from '@app/ScenarioData';
import { hamSdrO02Data } from './o02-too-much-of-a-good-thing';
import { hamSdrO03Data } from './o03-real-or-radio';
import { hamSdrO04Data } from './o04-the-second-receiver';
import { hamSdrO05Data } from './o05-how-far-off';
import { hamSdrO06Data } from './o06-length-direction-place';
import { withRowPlaces } from './row-places';
import { hamTechS01Data } from './s01-first-signal';
import { hamTechS02Data } from './s02-power-on-the-bench';
import { hamTechS03Data } from './s03-your-first-contact';
import { hamTechS04Data } from './s04-i-can-hear-them';
import { hamTechS05Data } from './s05-build-better-antenna';
import { hamTechS06Data } from './s06-where-did-the-watts-go';
import { hamTechS07Data } from './s07-it-only-fails-on-transmit';
import { hamTechS08Data } from './s08-noise-in-the-shack';
import { hamTechS09Data } from './s09-send-the-message';
import { hamTechS10Data } from './s10-beyond-the-local-horizon';
import { hamTechS11Data } from './s11-a-contact-through-space';
import { hamTechS12Data } from './s12-your-station-your-call';

/** The one place that sets the play order. A new opening mission is its import and one line after hamSdrO06Data. */
const ORDER: ScenarioData[] = [
  hamTechS01Data,
  hamSdrO02Data,
  hamSdrO03Data,
  hamSdrO04Data,
  hamSdrO05Data,
  hamSdrO06Data,
  hamTechS05Data,
  hamTechS02Data,
  hamTechS03Data,
  hamTechS04Data,
  hamTechS06Data,
  hamTechS07Data,
  hamTechS08Data,
  hamTechS09Data,
  hamTechS11Data,
  hamTechS10Data,
  hamTechS12Data,
];

/**
 * A saved game holds nothing but completed ids, and until version 2 the order was S1 to S12 by number. These missions ask
 * for less than the one before them, so that whatever a player had open then stays open: S2 needed S1, S5 needed S4 (and so
 * S1), and S10 needed S9.
 */
const PREREQUISITE_OVERRIDES: Readonly<Record<string, string>> = {
  [hamTechS05Data.id]: hamTechS01Data.id,
  [hamTechS02Data.id]: hamTechS01Data.id,
  [hamTechS10Data.id]: hamTechS09Data.id,
};

/** Play order with each scenario unlocked by the one before it, numbered by its place */
export const hamTechScenarios: ScenarioData[] = ORDER.map((s, i) => ({
  ...s,
  objectives: withRowPlaces(s.objectives, s.settings.hamStation),
  number: i + 1,
  isDisabled: false,
  prerequisiteScenarioIds: i === 0 ? [] : [PREREQUISITE_OVERRIDES[s.id] ?? ORDER[i - 1].id],
}));
