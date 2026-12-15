import { readFileSync } from 'node:fs';
import { EXPERIMENT_CODE_ALPHABET, EXPERIMENT_CODE_LENGTH, normalizeExperimentCode } from '@app/experiments/experiment-code';
import { ACTIVE_EXPERIMENTS, RETIRED_EXPERIMENT_CODES } from '@app/experiments/experiment-manifest';
import { serializePublicExperimentMetadata } from '@app/experiments/experiment-public';
import { ExperimentRegistry, experimentRegistry } from '@app/experiments/experiment-registry';
import { fmVoiceReceiveBandwidth } from '@app/experiments/fm-voice-receive-bandwidth';

/** The public file agreed in the experiment contract */
const CONTRACT_PUBLIC_METADATA = {
  schemaVersion: 1,
  experiments: [{ id: 'fm-voice-receive-bandwidth', code: 'HTQRV', revision: 1, title: 'FM voice and receive bandwidth', labId: 'modulation' }],
};

describe('normalizeExperimentCode', () => {
  it.each([
    ['HTQRV', 'HTQRV'],
    ['htqrv', 'HTQRV'],
    ['  hTqRv \n', 'HTQRV'],
    ['HT-QRV', 'HTQRV'],
    ['ht qrv', 'HTQRV'],
    ['ＨＴＱＲＶ', 'HTQRV'], // full-width letters from a phone keyboard
  ])('%j -> %s', (raw, code) => {
    expect(normalizeExperimentCode(raw)).toEqual({ ok: true, code });
  });

  it('rejects empty input with a prompt', () => {
    const r = normalizeExperimentCode('   ');
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toBe('empty');
  });

  it('rejects the wrong length and says how many characters', () => {
    const r = normalizeExperimentCode('HTQR');
    expect(r.ok === false && r.reason).toBe('length');
    expect(r.ok === false && r.message).toMatch(/5/u);
  });

  it('names the characters that codes never use (O, 0, I, 1, B, 8, S, 5, Z, 2, L)', () => {
    const r = normalizeExperimentCode('HT0RV');
    expect(r.ok === false && r.reason).toBe('characters');
    expect(r.ok === false && r.invalidChars).toEqual(['0']);
    expect(r.ok === false && r.message).toContain('0');
  });

  it('alphabet has 25 unambiguous symbols and codes are 5 long', () => {
    expect(EXPERIMENT_CODE_LENGTH).toBe(5);
    expect(new Set(EXPERIMENT_CODE_ALPHABET).size).toBe(25);
    for (const ch of 'O0I1B8S5Z2L') {
      expect(EXPERIMENT_CODE_ALPHABET).not.toContain(ch);
    }
  });
});

describe('ExperimentRegistry lookup', () => {
  const registry = experimentRegistry();

  it('finds HTQRV whatever the case or spacing', () => {
    const r = registry.lookup(' htq rv ');
    expect(r.status).toBe('found');
    expect(r.status === 'found' && r.experiment.id).toBe('fm-voice-receive-bandwidth');
    expect(r.status === 'found' && r.experiment.title).toBe('FM voice and receive bandwidth');
  });

  it('reports a well-formed but unknown code with a refresh hint', () => {
    const r = registry.lookup('AAAAA');
    expect(r.status).toBe('unknown');
    expect(r.status === 'unknown' && r.message).toMatch(/check|refresh|update/iu);
  });

  it('reports malformed codes as invalid', () => {
    expect(registry.lookup('HTQ').status).toBe('invalid');
  });

  it('accepts the current or an older revision, flags a newer one', () => {
    expect(registry.lookup('HTQRV', 1).status).toBe('found');
    const r = registry.lookup('HTQRV', 2);
    expect(r.status).toBe('unsupported-revision');
    expect(r.status === 'unsupported-revision' && r.message).toMatch(/refresh|update|reload/iu);
  });

  it('reports a retired code by its note', () => {
    const custom = new ExperimentRegistry(ACTIVE_EXPERIMENTS, [{ code: 'KMNPQ', id: 'old-lab', note: 'Replaced by HTQRV.' }]);
    const r = custom.lookup('kmnpq');
    expect(r.status).toBe('retired');
    expect(r.status === 'retired' && r.message).toContain('Replaced by HTQRV.');
  });

  it('refuses a duplicate code across active and retired lists', () => {
    expect(() => new ExperimentRegistry(ACTIVE_EXPERIMENTS, [{ code: 'HTQRV', id: 'x', note: '' }])).toThrow();
    expect(() => new ExperimentRegistry([fmVoiceReceiveBandwidth, fmVoiceReceiveBandwidth], [])).toThrow();
  });

  it('the shipped manifest has unique, well-formed codes and ids', () => {
    const codes = [...ACTIVE_EXPERIMENTS.map((e) => e.code), ...RETIRED_EXPERIMENT_CODES.map((r) => r.code)];
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(normalizeExperimentCode(code)).toEqual({ ok: true, code });
    }
    const ids = ACTIVE_EXPERIMENTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('definitions are frozen', () => {
    const def = registry.getById('fm-voice-receive-bandwidth');
    expect(Object.isFrozen(def)).toBe(true);
    expect(Object.isFrozen(def?.receiver)).toBe(true);
  });
});

describe('unlisted experiments', () => {
  it('opens the open bench by code while leaving it out of the public metadata', () => {
    const registry = experimentRegistry();

    const found = registry.lookup('PDKW4');

    expect(found.status).toBe('found');
    expect(registry.publicMetadata().experiments.map((e) => e.code)).not.toContain('PDKW4');
  });
});

describe('public metadata', () => {
  it('matches the contract and the exporter output', () => {
    expect(experimentRegistry().publicMetadata()).toEqual(CONTRACT_PUBLIC_METADATA);
    expect(JSON.parse(serializePublicExperimentMetadata())).toEqual(CONTRACT_PUBLIC_METADATA);
    expect(serializePublicExperimentMetadata().endsWith('}\n')).toBe(true);
  });

  it('the exporter script uses the shared serializer', () => {
    const script = readFileSync('scripts/experiments/export-public.mts', 'utf8');
    expect(script).toContain('serializePublicExperimentMetadata');
    expect(script).toContain('--check');
  });
});
