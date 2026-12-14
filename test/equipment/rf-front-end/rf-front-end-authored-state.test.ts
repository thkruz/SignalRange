/**
 * Building a front end must not write into the scenario's authored config (phase 51). The OMT stores its drawn
 * unit isolation in its state; with the authored object shared, each rebuild read the previous unit's isolation
 * as its base and compounded it (found through the plant C1 identity test after the polarization fix, #256).
 *
 * Covered here: nested mutable state (arrays and objects inside a module's state), deterministic reconstruction
 * (same seed, same config gives an identical front end), and independence of two stations built at the same time
 * from one authored configuration.
 */
import { vermontGroundStation } from '@app/campaigns/nats/ground-stations';
import { createRFFrontEnd } from '@app/equipment/rf-front-end/rf-front-end-factory';
import { EventBus } from '@app/events/event-bus';
import { Rng } from '@app/simulation/rng';
import { afterEach, describe, expect, it } from 'vitest';

type FrontEndConfig = Parameters<typeof createRFFrontEnd>[1];
type Mutable = Record<string, unknown>;

const authoredConfig = (): FrontEndConfig => vermontGroundStation.rfFrontEnds[0] as unknown as FrontEndConfig;

const build = (id: string, config: FrontEndConfig) => {
  const host = document.createElement('div');
  host.id = id;
  document.body.appendChild(host);

  return createRFFrontEnd(id, config);
};

/** Module states that are plain data (no class instances), keyed by module */
const moduleStates = (fe: ReturnType<typeof createRFFrontEnd>): Record<string, Mutable> => {
  const state = fe.state as unknown as Record<string, unknown>;
  const out: Record<string, Mutable> = {};
  for (const [key, value] of Object.entries(state)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) out[key] = value as Mutable;
  }

  return out;
};

/** Every nested array or plain object reachable from a value, with its path */
const nestedContainers = (value: unknown, path: string, out: { path: string; ref: object }[] = []): { path: string; ref: object }[] => {
  if (value === null || typeof value !== 'object') return out;
  out.push({ path, ref: value });
  for (const [k, v] of Object.entries(value)) nestedContainers(v, `${path}.${k}`, out);

  return out;
};

afterEach(() => {
  EventBus.destroy();
  document.body.innerHTML = '';
});

describe('front end built from an authored config (phase 51, #256 follow-up)', () => {
  it('leaves the authored module state untouched, so two builds from one config draw the same unit', () => {
    const authored = { omt: { crossPolIsolation: 28.5 } } as unknown as FrontEndConfig;
    const once = () => {
      Rng.setSeed(1234);
      document.body.innerHTML = '';

      return build('fe-root', authored).omtModule.state.crossPolIsolation;
    };
    const first = once();
    const second = once();

    expect((authored as unknown as { omt: { crossPolIsolation: number } }).omt.crossPolIsolation).toBe(28.5);
    expect(second).toBe(first);
  });

  it('shares no nested array or object with the authored config, at any depth', () => {
    const authored = authoredConfig();
    const before = JSON.stringify(authored);
    const fe = build('fe-nested', authored);

    const authoredRefs = new Set(nestedContainers(authored, 'authored').map((c) => c.ref));
    const shared = Object.entries(moduleStates(fe)).flatMap(([key, s]) =>
      nestedContainers(s, key)
        .filter((c) => authoredRefs.has(c.ref))
        .map((c) => c.path)
    );
    expect(shared).toEqual([]);

    // Writing into every nested container of the live state leaves the authored config as it was
    for (const [key, s] of Object.entries(moduleStates(fe))) {
      for (const { ref } of nestedContainers(s, key)) {
        if (Array.isArray(ref)) ref.push('mutated' as never);
        else (ref as Mutable).__mutated = true;
      }
    }
    expect(JSON.stringify(authored)).toBe(before);
  });

  it('rebuilds deterministically: same seed and config give identical module state', () => {
    const snapshot = () => {
      Rng.setSeed(4242);
      document.body.innerHTML = '';
      EventBus.destroy();

      return JSON.stringify(moduleStates(build('fe-det', authoredConfig())));
    };

    expect(snapshot()).toBe(snapshot());
  });

  it('keeps two stations built at once from one config independent', () => {
    Rng.setSeed(7);
    const authored = authoredConfig();
    const a = build('fe-a', authored);
    const b = build('fe-b', authored);

    const isolationB = b.omtModule.state.crossPolIsolation;
    a.omtModule.state.crossPolIsolation = 5;
    const tapsA = (a.state as unknown as { coupler: { availableTapPointsA: unknown[] } }).coupler.availableTapPointsA;
    const tapsB = (b.state as unknown as { coupler: { availableTapPointsA: unknown[] } }).coupler.availableTapPointsA;
    tapsA.push('mutated');

    expect(b.omtModule.state.crossPolIsolation).toBe(isolationB);
    expect(tapsB).not.toContain('mutated');
    expect(tapsA).not.toBe(tapsB);
  });
});
