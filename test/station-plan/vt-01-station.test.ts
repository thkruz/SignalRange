/**
 * @file vt-01-station.test - Release test: the KLGS connection check finds nothing new in the Vermont station as wired
 */
import type { Finding } from '@klgs/station-plan';
import { describe, expect, it } from 'vitest';
import { APPROVED as STATIONS_APPROVED } from '../../src/site3d/editor/station-plan/check-layout';
import { check, inWords, vt01 } from './check-station';

const APPROVED = STATIONS_APPROVED['VT-01'];

const key = (f: Finding): string => `${f.code} ${f.ports[0]}`;
const words = (findings: Finding[]): string[] => findings.map((f) => inWords(f, vt01));

describe('the Vermont station, as wired', () => {
  const findings = check(vt01);

  it('has no error', () => {
    expect(words(findings.filter((f) => f.severity === 'error'))).toEqual([]);
  });

  it('has no warning that is not approved', () => {
    expect(words(findings.filter((f) => f.severity === 'warning' && !Object.hasOwn(APPROVED, key(f))))).toEqual([]);
  });

  it('has no approval left over for a warning that is gone', () => {
    const found = new Set(findings.filter((f) => f.severity === 'warning').map(key));

    expect(Object.keys(APPROVED).filter((k) => !found.has(k))).toEqual([]);
  });
});
