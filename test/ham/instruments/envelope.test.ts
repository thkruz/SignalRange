import { MEASUREMENT_ENVELOPE_SCHEMA, validateMeasurementEnvelope } from '@app/ham/instruments/contracts';
import { describe, expect, it } from 'vitest';

const good = () => ({
  schema: MEASUREMENT_ENVELOPE_SCHEMA,
  version: 1,
  source: 'simulated',
  instrument: { model: 'synthetic' },
  requested: { startHz: 1e8, label: 'sweep' },
  actual: { startHz: 1e8, averaging: true },
  processing: [{ step: 'smooth', params: { window: 3 } }, { step: 'trim' }],
  startedAtIso: '2026-12-18T10:00:00Z',
  endedAtIso: '2026-12-18T10:00:01.250Z',
  durationMs: 1250,
  validity: { ok: true },
});

const errorsOf = (x: unknown): readonly string[] => {
  const r = validateMeasurementEnvelope(x);
  if (r.ok === true) {
    throw new Error('expected rejection');
  }
  return r.errors;
};

describe('envelope validator', () => {
  it('accepts a complete envelope and returns a frozen copy', () => {
    const r = validateMeasurementEnvelope(good());
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(Object.isFrozen(r.value)).toBe(true);
      expect(r.value.processing.map((p) => p.step)).toEqual(['smooth', 'trim']);
    }
  });

  it('rejects an extra top-level key (no serial number field exists)', () => {
    expect(errorsOf({ ...good(), serialNumber: 'ABC123' }).join()).toContain('unknown key "serialNumber"');
  });

  it('rejects an extra key at every nested level', () => {
    expect(errorsOf({ ...good(), instrument: { model: 'x', serial: '1' } }).join()).toContain('unknown key "serial"');
    expect(errorsOf({ ...good(), processing: [{ step: 'a', cmd: 'rm' }] }).join()).toContain('unknown key "cmd"');
    expect(errorsOf({ ...good(), validity: { ok: true, note: 'x' } }).join()).toContain('unknown key "note"');
    expect(errorsOf({ ...good(), uncertainty: { value: 1, unit: 'dB', basis: 'b', path: 'C:/x' } }).join()).toContain('unknown key "path"');
  });

  it.each(['schema', 'version', 'source', 'instrument', 'requested', 'actual', 'processing', 'startedAtIso', 'endedAtIso', 'durationMs', 'validity'])(
    'rejects a missing required key: %s',
    (key) => {
      const e = good() as Record<string, unknown>;
      delete e[key];
      expect(errorsOf(e).join()).toContain(`missing required key "${key}"`);
    }
  );

  it('rejects a missing instrument model and never defaults it', () => {
    expect(errorsOf({ ...good(), instrument: {} }).join()).toContain('missing required key "model"');
  });

  it.each([
    ['NaN duration', { durationMs: Number.NaN }],
    ['Infinity duration', { durationMs: Number.POSITIVE_INFINITY }],
    ['negative duration', { durationMs: -1 }],
    ['NaN setting', { requested: { startHz: Number.NaN } }],
    ['Infinity setting', { actual: { startHz: Number.NEGATIVE_INFINITY } }],
    ['null setting', { actual: { startHz: null } }],
    ['string duration', { durationMs: '12' }],
    ['array instrument', { instrument: [] }],
    ['bad source', { source: 'real' }],
    ['bad version', { version: 2 }],
    ['non-ISO time', { startedAtIso: '2026-12-18 10:00:00' }],
    ['end before start', { endedAtIso: '2026-12-18T09:00:00Z' }],
    ['invalid with no reason', { validity: { ok: false } }],
    ['negative uncertainty', { uncertainty: { value: -1, unit: 'dB', basis: 'b' } }],
  ])('rejects %s', (_name, patch) => {
    expect(validateMeasurementEnvelope({ ...good(), ...patch }).ok).toBe(false);
  });

  it('rejects non-objects', () => {
    for (const x of [null, undefined, 3, 'x', [], true]) {
      expect(validateMeasurementEnvelope(x).ok).toBe(false);
    }
  });

  it("preserves 'unknown' as a distinct stated value", () => {
    const r = validateMeasurementEnvelope({
      ...good(),
      instrument: { model: 'unknown', profileRevision: 'unknown', firmware: 'unknown' },
      actual: { gainDb: 'unknown', offset: 0 },
    });
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect(r.value.instrument).toEqual({ model: 'unknown', profileRevision: 'unknown', firmware: 'unknown' });
      expect(r.value.actual.gainDb).toBe('unknown');
      expect(r.value.actual.gainDb).not.toBe(0);
      expect(r.value.actual.offset).toBe(0);
    }
  });

  it('fills no default for an absent optional value', () => {
    const r = validateMeasurementEnvelope(good());
    expect(r.ok).toBe(true);
    if (r.ok === true) {
      expect('firmware' in r.value.instrument).toBe(false);
      expect('profileRevision' in r.value.instrument).toBe(false);
      expect('referencePlane' in r.value).toBe(false);
      expect('calibrationId' in r.value).toBe(false);
      expect('uncertainty' in r.value).toBe(false);
      expect('params' in (r.value.processing[1] as object)).toBe(false);
    }
  });

  it('accepts live and recorded sources and an invalid-with-reason state', () => {
    for (const source of ['live', 'recorded']) {
      expect(validateMeasurementEnvelope({ ...good(), source }).ok).toBe(true);
    }
    const r = validateMeasurementEnvelope({ ...good(), validity: { ok: false, reason: 'sweep aborted' } });
    expect(r.ok).toBe(true);
  });
});
