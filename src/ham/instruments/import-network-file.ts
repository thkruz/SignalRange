/**
 * Imports Touchstone or the library's native JSON text into a network measurement with `source: 'recorded'`.
 * The caller already holds the text: this module does no file, network or device access.
 *
 * The caller must say which channels the instrument really measured (`measuredChannels`). When they do not, the
 * measurement is undeclared and the library refuses four-term operations on it (see `fourTermSampleAt`); nothing here
 * marks channels as declared on the caller's behalf.
 */
import { CHANNELS, type Channel, createNetworkTrace, type NetworkTrace, parseNetworkTraceJson, readTouchstone } from '@rftk/network';
import { type InstrumentIdentity, MEASUREMENT_ENVELOPE_SCHEMA, MEASUREMENT_ENVELOPE_VERSION, type MeasurementEnvelope, type ProcessingStep } from './contracts';
import { createNetworkMeasurement, type NetworkMeasurement } from './network-measurement';

export type NetworkFileFormat = { readonly kind: 'touchstone'; readonly portCount: 1 | 2 } | { readonly kind: 'native-json' };

export interface ImportNetworkFileOptions {
  readonly text: string;
  readonly format: NetworkFileFormat;
  /** Channels the instrument really measured. Omit to leave the measurement undeclared. */
  readonly measuredChannels?: readonly Channel[];
  /** When the import happened (UTC ISO-8601). Supplied by the caller; this module reads no clock. */
  readonly importedAtIso: string;
  /** Defaults to `{ model: 'unknown' }`: an import does not know the instrument. */
  readonly instrument?: InstrumentIdentity;
  readonly referencePlane?: string;
  readonly calibrationId?: string;
}

export type ImportRefusalCode = 'parse-failed' | 'channels-not-in-file' | 'envelope-invalid';

export type ImportNetworkFileResult =
  | { readonly ok: true; readonly measurement: NetworkMeasurement; readonly channelsDeclared: boolean }
  | { readonly ok: false; readonly code: ImportRefusalCode; readonly message: string };

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function withDeclaredChannels(trace: NetworkTrace, measured: readonly Channel[]): NetworkTrace {
  const missing = measured.filter((c) => !trace.presentChannels.includes(c));
  if (missing.length > 0) {
    throw new Error(`channels not in the file: ${missing.join(', ')}`);
  }
  const channels: { [C in Channel]?: NetworkTrace['channels'][C] } = {};
  const orientation: NetworkTrace['orientation'] = {};
  const keep = CHANNELS.filter((c) => measured.includes(c));
  const o = trace.orientation as Record<string, 1 | 2 | undefined>;
  const o2 = orientation as Record<string, 1 | 2 | undefined>;
  for (const c of keep) {
    channels[c] = trace.channels[c];
    o2[c] = o[c];
  }
  return createNetworkTrace({
    frequenciesHz: trace.frequenciesHz,
    referenceOhms: trace.referenceOhms,
    portCount: trace.portCount,
    presentChannels: keep,
    channels: channels as never,
    validity: trace.validity,
    orientation,
    channelsDeclared: true,
  });
}

export function importNetworkFile(options: ImportNetworkFileOptions): ImportNetworkFileResult {
  const declared = options.measuredChannels !== undefined;
  let trace: NetworkTrace;
  try {
    if (options.format.kind === 'touchstone') {
      trace = readTouchstone(options.text, options.format.portCount, declared ? { measuredChannels: [...(options.measuredChannels as readonly Channel[])] } : undefined);
    } else {
      trace = parseNetworkTraceJson(options.text);
      if (declared) {
        trace = withDeclaredChannels(trace, options.measuredChannels as readonly Channel[]);
      }
    }
  } catch (e) {
    const msg = message(e);
    return { ok: false, code: msg.startsWith('channels not in the file') ? 'channels-not-in-file' : 'parse-failed', message: msg };
  }
  const steps: ProcessingStep[] = [
    { step: options.format.kind === 'touchstone' ? 'import-touchstone' : 'import-native-json', params: { channelsDeclared: trace.channelsDeclared } },
  ];
  const envelope: MeasurementEnvelope = {
    schema: MEASUREMENT_ENVELOPE_SCHEMA,
    version: MEASUREMENT_ENVELOPE_VERSION,
    source: 'recorded',
    instrument: options.instrument ?? { model: 'unknown' },
    requested: {},
    actual: {},
    ...(options.referencePlane !== undefined ? { referencePlane: options.referencePlane } : {}),
    ...(options.calibrationId !== undefined ? { calibrationId: options.calibrationId } : {}),
    processing: steps,
    startedAtIso: options.importedAtIso,
    endedAtIso: options.importedAtIso,
    durationMs: 0,
    validity: { ok: true },
  };
  const made = createNetworkMeasurement(trace, envelope);
  if (made.ok === false) {
    return { ok: false, code: 'envelope-invalid', message: made.errors.join('; ') };
  }
  return { ok: true, measurement: made.measurement, channelsDeclared: trace.channelsDeclared };
}
