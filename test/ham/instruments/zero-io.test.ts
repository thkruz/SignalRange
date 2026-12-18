/**
 * Zero physical I/O, demonstrated: every device, network, worker, storage and node I/O surface is replaced by a
 * recording thrower, then the whole exercise (import, validate, four-term sample, two-tone both directions, describe)
 * runs on every fixture. Nothing may be touched.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const touched = vi.hoisted(() => [] as string[]);
const thrower = (name: string) =>
  new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then' || prop === '__esModule' || typeof prop === 'symbol') {
          return undefined;
        }
        touched.push(`${name}.${String(prop)}`);
        throw new Error(`I/O touched: ${name}.${String(prop)}`);
      },
    }
  );

vi.mock('node:fs', () => thrower('node:fs'));
vi.mock('fs', () => thrower('fs'));
vi.mock('node:child_process', () => thrower('node:child_process'));
vi.mock('child_process', () => thrower('child_process'));
vi.mock('node:net', () => thrower('node:net'));
vi.mock('net', () => thrower('net'));

import { describeResult, runTwoToneExercise } from '@app/ham/instruments/experiments/two-tone-filter';
import { fourTermSampleAt, gridHertz } from '@app/ham/instruments/network-measurement';
import { dbm, FIXTURE_NAMES, loadFixture } from './helpers';

const saved = new Map<string, PropertyDescriptor | undefined>();
const targets: Array<[object, string]> = [];

function trap(host: object, key: string, label: string): void {
  targets.push([host, key]);
  saved.set(`${label}`, Object.getOwnPropertyDescriptor(host, key));
  Object.defineProperty(host, key, {
    configurable: true,
    get() {
      touched.push(label);
      throw new Error(`I/O touched: ${label}`);
    },
  });
}

describe('zero physical I/O', () => {
  beforeAll(() => {
    for (const k of ['usb', 'serial', 'hid', 'bluetooth']) {
      trap(navigator, k, `navigator.${k}`);
    }
    for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'Worker', 'SharedWorker', 'indexedDB', 'EventSource']) {
      trap(globalThis, k, `globalThis.${k}`);
    }
  });
  afterAll(() => {
    for (const [host, key] of targets) {
      const label = [...saved.keys()].find((l) => l.endsWith(`.${key}`));
      const d = label ? saved.get(label) : undefined;
      if (d) {
        Object.defineProperty(host, key, d);
      } else {
        delete (host as Record<string, unknown>)[key];
      }
    }
  });

  it('the traps are live (a read of each throws and is recorded)', () => {
    const before = touched.length;
    expect(() => (navigator as unknown as { usb: unknown }).usb).toThrow(/I\/O touched/u);
    expect(() => (globalThis as unknown as { fetch: unknown }).fetch).toThrow(/I\/O touched/u);
    expect(touched.length).toBe(before + 2);
    touched.length = 0;
  });

  it('runs the whole exercise on every fixture without touching any of them', () => {
    let ran = 0;
    for (const name of FIXTURE_NAMES) {
      const m = loadFixture(name);
      for (const f of gridHertz(m)) {
        for (const direction of ['forward', 'reverse'] as const) {
          const r = runTwoToneExercise(m, { frequency: f, level: dbm(-10) }, { frequency: gridHertz(m)[0] as never, level: dbm(0) }, direction);
          describeResult(r);
          ran++;
        }
        fourTermSampleAt(m, f);
      }
      loadFixture(name, 'undeclared');
    }
    expect(ran).toBe(FIXTURE_NAMES.length * 9 * 2);
    expect(touched).toEqual([]);
  });
});
