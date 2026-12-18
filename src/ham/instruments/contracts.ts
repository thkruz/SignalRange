/**
 * Provenance envelope shared by every instrument measurement (Phase 54a).
 *
 * Pure data and hand-written type guards: no I/O, no clock, no schema library. The envelope has no field for
 * serial numbers, machine paths, coordinates or command strings, and the validator rejects any key it does not know,
 * so none can be carried by accident. It never fills a default: a missing required key is an error, and the literal
 * 'unknown' (where allowed) is a stated fact that differs from zero and from absent.
 */

export const MEASUREMENT_ENVELOPE_SCHEMA = 'signalrange.instrument-measurement';
export const MEASUREMENT_ENVELOPE_VERSION = 1;

/** The literal that says "the producer did not tell us". Distinct from 0, '' and an absent key. */
export const UNKNOWN = 'unknown' as const;
export type Unknown = typeof UNKNOWN;

export type MeasurementSource = 'simulated' | 'recorded' | 'live';

export type SettingValue = number | string | boolean;
export type SettingsRecord = Readonly<Record<string, SettingValue>>;

export interface InstrumentIdentity {
  /** Model name, or 'unknown'. 'synthetic' marks made-up fixture data. */
  readonly model: string;
  readonly profileRevision?: string;
  readonly firmware?: string;
}

export interface ProcessingStep {
  readonly step: string;
  readonly params?: SettingsRecord;
}

export type Validity = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface Uncertainty {
  readonly value: number;
  readonly unit: string;
  readonly basis: string;
}

export interface MeasurementEnvelope {
  readonly schema: typeof MEASUREMENT_ENVELOPE_SCHEMA;
  readonly version: typeof MEASUREMENT_ENVELOPE_VERSION;
  readonly source: MeasurementSource;
  readonly instrument: InstrumentIdentity;
  readonly requested: SettingsRecord;
  readonly actual: SettingsRecord;
  readonly referencePlane?: string;
  readonly calibrationId?: string;
  /** Steps applied after capture, in order. */
  readonly processing: readonly ProcessingStep[];
  readonly startedAtIso: string;
  readonly endedAtIso: string;
  readonly durationMs: number;
  readonly validity: Validity;
  readonly uncertainty?: Uncertainty;
}

export type EnvelopeValidation = { readonly ok: true; readonly value: MeasurementEnvelope } | { readonly ok: false; readonly errors: readonly string[] };

const MAX_TEXT = 200;
const MAX_KEYS = 64;
const MAX_STEPS = 64;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

class Collector {
  readonly errors: string[] = [];
  add(path: string, msg: string): void {
    this.errors.push(`${path}: ${msg}`);
  }
}

/** Reports every key of `obj` that is not listed; also keys that are listed as required but missing. */
function checkKeys(c: Collector, path: string, obj: Record<string, unknown>, required: readonly string[], optional: readonly string[]): void {
  for (const k of Object.keys(obj)) {
    if (!required.includes(k) && !optional.includes(k)) {
      c.add(path, `unknown key "${k}"`);
    }
  }
  for (const k of required) {
    if (!Object.hasOwn(obj, k) || obj[k] === undefined) {
      c.add(path, `missing required key "${k}"`);
    }
  }
}

function text(c: Collector, path: string, v: unknown): string | undefined {
  if (typeof v !== 'string') {
    c.add(path, 'must be a string');
    return undefined;
  }
  if (v.length === 0 || v.length > MAX_TEXT) {
    c.add(path, `must be 1 to ${MAX_TEXT} characters`);
    return undefined;
  }
  return v;
}

function finite(c: Collector, path: string, v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    c.add(path, 'must be a finite number');
    return undefined;
  }
  return v;
}

function settings(c: Collector, path: string, v: unknown): SettingsRecord | undefined {
  if (!isRecord(v)) {
    c.add(path, 'must be an object');
    return undefined;
  }
  const keys = Object.keys(v);
  if (keys.length > MAX_KEYS) {
    c.add(path, `at most ${MAX_KEYS} settings`);
  }
  const out: Record<string, SettingValue> = {};
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'number') {
      if (!Number.isFinite(x)) {
        c.add(`${path}.${k}`, 'must be a finite number');
      } else {
        out[k] = x;
      }
    } else if (typeof x === 'string' && x.length <= MAX_TEXT) {
      out[k] = x;
    } else if (typeof x === 'boolean') {
      out[k] = x;
    } else {
      c.add(`${path}.${k}`, 'must be a finite number, a short string or a boolean');
    }
  }
  return out;
}

function isoTime(c: Collector, path: string, v: unknown): number | undefined {
  if (typeof v !== 'string' || !ISO_UTC.test(v) || !Number.isFinite(Date.parse(v))) {
    c.add(path, 'must be a UTC ISO-8601 timestamp such as 2026-12-18T10:00:00Z');
    return undefined;
  }
  return Date.parse(v);
}

function instrument(c: Collector, v: unknown): InstrumentIdentity | undefined {
  if (!isRecord(v)) {
    c.add('instrument', 'must be an object');
    return undefined;
  }
  checkKeys(c, 'instrument', v, ['model'], ['profileRevision', 'firmware']);
  const model = 'model' in v ? text(c, 'instrument.model', v.model) : undefined;
  const out: { model: string; profileRevision?: string; firmware?: string } = { model: model ?? '' };
  for (const k of ['profileRevision', 'firmware'] as const) {
    if (k in v && v[k] !== undefined) {
      const s = text(c, `instrument.${k}`, v[k]);
      if (s !== undefined) {
        out[k] = s;
      }
    }
  }
  return out;
}

function processing(c: Collector, v: unknown): ProcessingStep[] | undefined {
  if (!Array.isArray(v)) {
    c.add('processing', 'must be an array');
    return undefined;
  }
  if (v.length > MAX_STEPS) {
    c.add('processing', `at most ${MAX_STEPS} steps`);
  }
  const out: ProcessingStep[] = [];
  v.forEach((s: unknown, i) => {
    const p = `processing[${i}]`;
    if (!isRecord(s)) {
      c.add(p, 'must be an object');
      return;
    }
    checkKeys(c, p, s, ['step'], ['params']);
    const step = text(c, `${p}.step`, s.step);
    const params = 'params' in s && s.params !== undefined ? settings(c, `${p}.params`, s.params) : undefined;
    if (step !== undefined) {
      out.push(params ? { step, params } : { step });
    }
  });
  return out;
}

function validity(c: Collector, v: unknown): Validity | undefined {
  if (!isRecord(v)) {
    c.add('validity', 'must be an object');
    return undefined;
  }
  if (v.ok === true) {
    checkKeys(c, 'validity', v, ['ok'], []);
    return { ok: true };
  }
  if (v.ok === false) {
    checkKeys(c, 'validity', v, ['ok', 'reason'], []);
    const reason = text(c, 'validity.reason', v.reason);
    return reason === undefined ? undefined : { ok: false, reason };
  }
  c.add('validity.ok', 'must be true or false');
  return undefined;
}

function uncertainty(c: Collector, v: unknown): Uncertainty | undefined {
  if (!isRecord(v)) {
    c.add('uncertainty', 'must be an object');
    return undefined;
  }
  checkKeys(c, 'uncertainty', v, ['value', 'unit', 'basis'], []);
  const value = finite(c, 'uncertainty.value', v.value);
  if (value !== undefined && value < 0) {
    c.add('uncertainty.value', 'must not be negative');
  }
  const unit = text(c, 'uncertainty.unit', v.unit);
  const basis = text(c, 'uncertainty.basis', v.basis);
  return value === undefined || unit === undefined || basis === undefined ? undefined : { value, unit, basis };
}

/**
 * Validates an untrusted value and returns a frozen copy built field by field. Rejects unknown keys at every level,
 * missing required keys, non-finite numbers and wrong types. Nothing is defaulted.
 */
export function validateMeasurementEnvelope(input: unknown): EnvelopeValidation {
  const c = new Collector();
  if (!isRecord(input)) {
    return { ok: false, errors: ['envelope: must be an object'] };
  }
  checkKeys(
    c,
    'envelope',
    input,
    ['schema', 'version', 'source', 'instrument', 'requested', 'actual', 'processing', 'startedAtIso', 'endedAtIso', 'durationMs', 'validity'],
    ['referencePlane', 'calibrationId', 'uncertainty']
  );
  if (input.schema !== MEASUREMENT_ENVELOPE_SCHEMA) {
    c.add('schema', `must be "${MEASUREMENT_ENVELOPE_SCHEMA}"`);
  }
  if (input.version !== MEASUREMENT_ENVELOPE_VERSION) {
    c.add('version', `must be ${MEASUREMENT_ENVELOPE_VERSION}`);
  }
  const source = input.source;
  if (source !== 'simulated' && source !== 'recorded' && source !== 'live') {
    c.add('source', 'must be simulated, recorded or live');
  }
  const inst = instrument(c, input.instrument);
  const requested = settings(c, 'requested', input.requested);
  const actual = settings(c, 'actual', input.actual);
  const proc = processing(c, input.processing);
  const start = isoTime(c, 'startedAtIso', input.startedAtIso);
  const end = isoTime(c, 'endedAtIso', input.endedAtIso);
  const durationMs = finite(c, 'durationMs', input.durationMs);
  if (durationMs !== undefined && durationMs < 0) {
    c.add('durationMs', 'must not be negative');
  }
  if (start !== undefined && end !== undefined && end < start) {
    c.add('endedAtIso', 'must not be before startedAtIso');
  }
  const valid = validity(c, input.validity);
  const referencePlane = 'referencePlane' in input && input.referencePlane !== undefined ? text(c, 'referencePlane', input.referencePlane) : undefined;
  const calibrationId = 'calibrationId' in input && input.calibrationId !== undefined ? text(c, 'calibrationId', input.calibrationId) : undefined;
  const unc = 'uncertainty' in input && input.uncertainty !== undefined ? uncertainty(c, input.uncertainty) : undefined;
  if (c.errors.length > 0 || inst === undefined || requested === undefined || actual === undefined || proc === undefined || valid === undefined) {
    return { ok: false, errors: c.errors.length > 0 ? c.errors : ['envelope: invalid'] };
  }
  const value: MeasurementEnvelope = {
    schema: MEASUREMENT_ENVELOPE_SCHEMA,
    version: MEASUREMENT_ENVELOPE_VERSION,
    source: source as MeasurementSource,
    instrument: Object.freeze(inst),
    requested: Object.freeze({ ...requested }),
    actual: Object.freeze({ ...actual }),
    ...(referencePlane !== undefined ? { referencePlane } : {}),
    ...(calibrationId !== undefined ? { calibrationId } : {}),
    processing: Object.freeze(proc.map((p) => Object.freeze(p))),
    startedAtIso: input.startedAtIso as string,
    endedAtIso: input.endedAtIso as string,
    durationMs: durationMs as number,
    validity: Object.freeze(valid),
    ...(unc !== undefined ? { uncertainty: Object.freeze(unc) } : {}),
  };
  return { ok: true, value: Object.freeze(value) };
}

export function isMeasurementEnvelope(input: unknown): input is MeasurementEnvelope {
  return validateMeasurementEnvelope(input).ok;
}
