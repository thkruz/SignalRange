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
import { contactPractice, hamTechS03Data } from './s03-your-first-contact';
import { hamTechS04Data } from './s04-i-can-hear-them';
import { hamTechS05Data } from './s05-build-better-antenna';
import { hamTechS06Data } from './s06-where-did-the-watts-go';
import { hamTechS07Data } from './s07-it-only-fails-on-transmit';
import { audioPractice, hamTechS08Data } from './s08-noise-in-the-shack';
import { hamTechS09Data } from './s09-send-the-message';
import { hamTechS10Data } from './s10-beyond-the-local-horizon';
import { hamTechS11Data } from './s11-a-contact-through-space';
import { hamTechS12Data } from './s12-your-station-your-call';

const main = [hamTechS01Data, hamSdrO02Data, hamSdrO03Data, hamSdrO04Data, hamSdrO05Data, hamSdrO06Data, hamTechS05Data, hamTechS02Data, hamTechS08Data, hamTechS03Data];
const practice = [hamTechS04Data, hamTechS06Data, hamTechS07Data, hamTechS09Data, hamTechS11Data, hamTechS10Data, hamTechS12Data];

// Keep earlier unlocks for everyone. Array order guides Continue and Next Mission.
const prerequisites: Record<string, string> = {
  [hamTechS05Data.id]: hamTechS01Data.id,
  [hamTechS02Data.id]: hamTechS01Data.id,
  [hamTechS03Data.id]: hamTechS02Data.id,
  [hamTechS10Data.id]: hamTechS09Data.id,
};

export const hamTechScenarios: ScenarioData[] = [...main, ...practice].map((s, i, order) => ({
  ...s,
  objectives: withRowPlaces(s.objectives, s.settings.hamStation),
  ...(i < main.length - 1 && s.settings.hamStation ? { settings: { ...s.settings, hamStation: { ...s.settings.hamStation, receiveOnly: true } } } : {}),
  number: i + 1,
  isDisabled: false,
  ...(i >= main.length ? { optionalPractice: true } : {}),
  prerequisiteScenarioIds: i === 0 ? [] : [prerequisites[s.id] ?? order[i - 1].id],
  ...(s.id === hamTechS03Data.id ? { recommendedAfterId: hamTechS08Data.id } : {}),
}));

export const hamFollowUps = [contactPractice, audioPractice].map((s) => ({
  ...s,
  objectives: withRowPlaces(s.objectives, s.settings.hamStation),
}));
