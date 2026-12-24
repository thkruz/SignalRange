import type { EvidenceEntry, HypothesisEntry, SampleSnapshot } from '@app/physical/evidence-log';
import { APP_SUBJECT_PREFIX, EUROSAT_APP_SUBJECT_PREFIX } from '@app/physical/evidence-log';
import { capacityNote, LAYER_LABEL, METRIC_LABEL, PROVENANCE_LABEL } from '@app/physical/reading-labels';
import type { SampleMetric, SampleProvenance, ServiceLayer } from '@app/physical/service-types';

/** The evidence log in the words of the notebook page. Reads entries; never changes one. */

export interface NotebookNames {
  /** The equipment an id belongs to, with the player-facing names; a plug belongs to its part and is named in `plug` */
  equipment(id: string): { id: string; label: string; plug?: string };
  /** Clock time of an entry, as the watch shows it */
  time(tS: number): string;
}

export interface NotebookRow {
  id: string;
  time: string;
  /** What was seen or done, with value and unit */
  text: string;
  /** Where the reading came from; empty when the text says it */
  source: string;
}

export interface NotebookGroup {
  id: string;
  label: string;
  /** Newest first */
  rows: NotebookRow[];
}

const STATUS_WORD: Record<string, string> = { unknown: 'no reading' };

const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function sampleText(sample: SampleSnapshot): string {
  const layer = LAYER_LABEL[sample.layer as ServiceLayer] ?? sample.layer;
  const metric = METRIC_LABEL[sample.metric as SampleMetric] ?? sample.metric;
  const name = sample.metric === 'status' ? layer : metric;
  if (typeof sample.value !== 'number') return `${name}: ${STATUS_WORD[sample.value] ?? sample.value}`;
  const value = Math.round(sample.value * 10) / 10;

  return `${name}: ${value}${sample.unit === 'state' || sample.unit === '' ? '' : ` ${sample.unit}`}`;
}

function sampleSource(sample: SampleSnapshot): string {
  const parts = [PROVENANCE_LABEL[sample.provenance as SampleProvenance] ?? sample.provenance];
  if (sample.endpointId !== undefined) parts.push(sample.endpointId);
  // The log says 'terminal-side capacity, not shared use'
  if (capacityNote({ metric: sample.metric as SampleMetric, layer: sample.layer as ServiceLayer })) parts.push('before other devices take their share');

  return parts.join(', ');
}

/** Where an entry is filed */
export function equipmentOf(entry: EvidenceEntry, names: NotebookNames): { id: string; label: string } {
  if (entry.selection !== undefined) return { id: 'path', label: 'Service path' };
  if (entry.subject.startsWith(APP_SUBJECT_PREFIX)) return { id: 'skylink-app', label: 'SkyLink app' };
  if (entry.subject.startsWith(EUROSAT_APP_SUBJECT_PREFIX)) return { id: 'eurosat-app', label: 'EuroSat app' };
  if (entry.subject.startsWith('workload:')) return { id: 'workload', label: 'Applications' };
  if (entry.source.eventId !== undefined) return { id: 'site', label: 'On site' };

  return names.equipment(entry.subject);
}

export function rowOf(entry: EvidenceEntry, names: NotebookNames): NotebookRow {
  const row = { id: entry.id, time: names.time(entry.tS) };
  if (entry.sample) return { ...row, text: sampleText(entry.sample), source: sampleSource(entry.sample) };

  const plug = entry.source.eventId === undefined ? names.equipment(entry.subject).plug : undefined;

  return { ...row, text: upper(entry.text), source: plug ?? '' };
}

/** Observations, actions and events by equipment: the equipment with the newest entry first, newest entry first in each */
export function groupEntries(entries: readonly EvidenceEntry[], names: NotebookNames): NotebookGroup[] {
  const groups = new Map<string, NotebookGroup>();
  // Readings of one moment keep the order they were taken in
  for (const entry of [...entries].sort((x, y) => y.tS - x.tS)) {
    if (entry.kind === 'hypothesis') continue;
    const { id, label } = equipmentOf(entry, names);
    const group = groups.get(id) ?? { id, label, rows: [] };
    group.rows.push(rowOf(entry, names));
    groups.set(id, group);
  }

  return [...groups.values()];
}

export const conclusionsOf = (entries: readonly EvidenceEntry[]): HypothesisEntry[] => entries.filter((e): e is HypothesisEntry => e.kind === 'hypothesis').reverse();

/**
 * Decides which new entries deserve the small "Noted" line. The same reading with the same result is announced once,
 * until it changes.
 */
export class NotedReadings {
  private seen_: number | null = null;
  private readonly last_ = new Map<string, string>();

  constructor(private readonly names_: NotebookNames) {}

  /** The line for entries recorded since the last call, or null */
  next(entries: readonly EvidenceEntry[]): string | null {
    // What a restored mission already holds is not news; a log that got shorter is a new one
    const from = this.seen_ === null || this.seen_ > entries.length ? entries.length : this.seen_;
    const isFirst = this.seen_ === null;
    this.seen_ = entries.length;
    const fresh: string[] = [];
    for (const entry of isFirst ? entries : entries.slice(from)) {
      if (entry.kind === 'hypothesis') continue;
      const { text } = rowOf(entry, this.names_);
      const s = entry.sample;
      const reading = s ? `${entry.subject}|${s.layer}|${s.metric}|${s.provenance}|${s.endpointId ?? ''}` : `${entry.subject}|${entry.verb ?? entry.kind}`;
      if (this.last_.get(reading) === text) continue;
      this.last_.set(reading, text);
      const { label } = equipmentOf(entry, this.names_);
      fresh.push(text.toLowerCase().startsWith(label.toLowerCase()) ? text : `${label}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`);
    }
    if (isFirst || fresh.length === 0) return null;

    return fresh.length === 1 ? `Noted: ${fresh[0]}` : `Noted: ${fresh[0].replace(/\.$/u, '')}, and ${fresh.length - 1} more`;
  }
}
