import { FallingBehind } from '@app/ham/hardware/falling-behind';
import type { EngineDiagnostics } from '@app/sdr/engine/engine-client';
import { describe, expect, it } from 'vitest';

const at = (refused: number, stalls = 0, underruns = 0, more: object = {}): EngineDiagnostics =>
  ({
    state: 'running',
    continuity: { report: { ringDroppedFrames: refused }, breaks: { 'source-stall': stalls } },
    audio: { underruns },
    simCost: { slow: false },
    ...more,
  }) as unknown as EngineDiagnostics;

describe('a receiver that falls behind', () => {
  it('is noticed by refused blocks, stalls and sound that ran out, even when the simulated radio is fast enough', () => {
    const b = new FallingBehind();
    expect(b.read(at(0), 0)).toBe(false);
    expect(b.read(at(1), 1000)).toBe(false);
    expect(b.read(at(1, 1), 2000)).toBe(false);
    expect(b.read(at(1, 1, 1), 3000)).toBe(true);
  });

  it('is not reported for rare losses, and the report ends when the losses end', () => {
    const b = new FallingBehind();
    b.read(at(0), 0);
    for (let i = 1; i < 10; i++) expect(b.read(at(i), i * 8000), `loss ${i}`).toBe(false);
    const c = new FallingBehind();
    c.read(at(0), 0);
    expect(c.read(at(9), 1000)).toBe(true);
    expect(c.read(at(9), 5000)).toBe(true);
    expect(c.read(at(9), 12_000)).toBe(false);
  });

  it('starts again with a new session, and still listens to the radio itself', () => {
    const b = new FallingBehind();
    b.read(at(0), 0);
    expect(b.read(at(20), 1000)).toBe(true);
    expect(b.read(at(0), 2000)).toBe(false);
    expect(b.read(at(20, 0, 0, { state: 'idle' }), 3000)).toBe(false);
    expect(b.read(at(20), 4000)).toBe(false);
    expect(b.read(at(20, 0, 0, { simCost: { slow: true } }), 5000)).toBe(true);
  });
});
