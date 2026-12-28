import { describe, expect, it } from 'vitest';
import { frameResult } from '../../../src/ham/ui/panels/packet-panel';

describe('packet frame log result', () => {
  it('reports a checksum failure only for a damaged frame', () => {
    expect(frameResult({ ok: true })).toBe('FCS ok');
    expect(frameResult({ ok: false, reason: 'fcs-fail' })).toBe('FCS fail');
    expect(frameResult({ ok: false, reason: 'not-addressed' })).toBe('heard, but not addressed to the node');
    expect(frameResult({ ok: false, reason: 'wrong-input-device' })).toBe('not decoded (wrong input device)');
  });
});
