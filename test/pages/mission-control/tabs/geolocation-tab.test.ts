import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Stand-in for the console core: the test decides what COMPUTE FIX returns */
const fake = vi.hoisted(() => {
  const state = {
    autoCapture: false,
    captureProgress: 0,
    captureStatus: 'idle',
    fix: null as null | { lat: number; lon: number; errorEllipse: null },
    lastCaptureMessage: '',
    measurements: [] as unknown[],
    selectedAdjacentNoradId: 1,
    stagedBandwidthMHz: 1,
    stagedFrequencyMHz: 6000,
  };
  return {
    state,
    pairMeasurements: [] as unknown[],
    nextFix: null as null | { lat: number; lon: number; errorEllipse: null },
  };
});

vi.mock('@app/equipment/geolocation-console/geolocation-console-core', () => ({
  GeolocationConsoleCore: {
    getInstance: () => ({
      adjacentSatellites: [{ noradId: 1, name: 'ADJ-1', ootkSatellite: { lla: () => ({ lat: 0, lon: 10 }) } }],
      primarySatellite: null,
      get state() {
        return fake.state;
      },
      get pairMeasurements() {
        return fake.pairMeasurements;
      },
      computeFix: () => {
        fake.state.fix = fake.nextFix;
      },
      clearMeasurements: () => {
        fake.state.fix = null;
        fake.pairMeasurements = [];
      },
      getLopDescriptors: () => [],
      startCapture: () => undefined,
      toggleAutoCapture: () => undefined,
      selectAdjacent: () => undefined,
      setStagedFrequencyMHz: () => undefined,
      setStagedBandwidthMHz: () => undefined,
      adjustStagedFrequencyMHz: () => undefined,
      adjustStagedBandwidthMHz: () => undefined,
    }),
  },
}));

vi.mock('@app/components/geo-map/geo-map', () => ({
  GeoMap: class {
    outerHtml = '<div class="geo-map-stub"></div>';
    attach = vi.fn();
    setLayers = vi.fn();
    dispose = vi.fn();
  },
}));

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { GeolocationTab } from '@app/pages/mission-control/tabs/geolocation-tab';

const summary = (): string => document.getElementById('geo-fix-summary')?.textContent ?? '';
const click = (id: string): void => document.getElementById(id)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('GeolocationTab fix summary after COMPUTE FIX (issue 301)', () => {
  let tab: GeolocationTab | null = null;

  afterEach(() => tab?.dispose());

  beforeEach(() => {
    document.body.innerHTML = '<div id="geo-root"></div>';
    fake.state.fix = null;
    fake.nextFix = null;
    fake.pairMeasurements = [{}, {}];
    tab = new GeolocationTab('geo-root');
  });

  it('says the captures will not solve, CLEAR resets it, and a later solve shows the coordinate', () => {
    expect(summary()).toContain('No fix yet');

    click('geo-compute-btn');
    expect(summary()).toContain('No fix. Those captures will not solve');

    click('geo-clear-btn');
    expect(summary()).toContain('No fix yet');

    fake.pairMeasurements = [{}, {}];
    click('geo-compute-btn');
    expect(summary()).toContain('will not solve');
    fake.nextFix = { lat: 12.3456, lon: -45.6789, errorEllipse: null };
    click('geo-compute-btn');
    expect(summary()).toContain('12.346°, -45.679°');

    // The flag was reset by the successful solve: losing the fix without a new failed solve reads "No fix yet"
    fake.state.fix = null;
    EventBus.getInstance().emit(Events.UPDATE);
    expect(summary()).toContain('No fix yet');
  });

  it('keeps "No fix yet" when COMPUTE FIX runs with no captures for the selected pair', () => {
    fake.pairMeasurements = [];
    click('geo-compute-btn');
    expect(summary()).toContain('No fix yet');
  });
});
