/**
 * @file sdr-cursor-passband - pure helpers behind the spectrum cursor read-out and the sideband passband drawing
 */

import { RealReceiver } from '@app/ham/hardware/real-receiver';
import {
  filterFromEdgeDrag,
  formatAge,
  formatCursorFrequency,
  hitTest,
  hzToX,
  levelAt,
  passbandEdges,
  pointerHz,
  rowAgeS,
  SIDEBAND_OFFSET_HZ,
  sidebandOf,
} from '@app/ham/ui/sdr/sdr-math';
import { SdrEngine } from '@app/sdr/engine/engine-client';
import { channelHalfWidthHz } from '@app/sdr/engine/engine-math';
import { describe, expect, it } from 'vitest';

const view = { centerHz: 7_100_000, spanHz: 100_000 };
const W = 1000; // 100 Hz per pixel
const V = 7_100_000;

describe('sideband selection', () => {
  it('matches the engine: USB, FT8, PKT upper; LSB lower; the rest centred', () => {
    expect(['USB', 'FT8', 'PKT'].map(sidebandOf)).toEqual(['upper', 'upper', 'upper']);
    expect(sidebandOf('LSB')).toBe('lower');
    expect(['AM', 'FM', 'CW', 'DMR', undefined].map(sidebandOf)).toEqual(['centred', 'centred', 'centred', 'centred', 'centred']);
  });

  it('uses the same near-edge offset as the engine channel width', () => {
    expect(channelHalfWidthHz('usb', 2700)).toBe(SIDEBAND_OFFSET_HZ + 2700);
    const [, hi] = passbandEdges(V, 2700, 'upper');
    expect(hi - V).toBe(channelHalfWidthHz('usb', 2700));
    const [lo] = passbandEdges(V, 2700, 'lower');
    expect(V - lo).toBe(channelHalfWidthHz('lsb', 2700));
  });
});

describe('passband edges per mode', () => {
  it('centres by default (simulated radio, AM, FM, CW)', () => {
    expect(passbandEdges(V, 3000)).toEqual([V - 1500, V + 1500]);
    expect(passbandEdges(V, 3000, 'centred')).toEqual([V - 1500, V + 1500]);
  });
  it('USB runs 300 Hz above the carrier, LSB is the mirror image', () => {
    expect(passbandEdges(V, 2700, 'upper')).toEqual([V + 300, V + 3000]);
    expect(passbandEdges(V, 2700, 'lower')).toEqual([V - 3000, V - 300]);
  });
});

describe('edge dragging', () => {
  it('centred: either edge sets twice the distance (unchanged)', () => {
    expect(filterFromEdgeDrag(V, V + 1500, 50_000)).toBe(3000);
    expect(filterFromEdgeDrag(V, V - 1500, 50_000)).toBe(3000);
  });
  it('USB: the outer edge sets the width, the inner edge stays 300 Hz from the carrier', () => {
    expect(filterFromEdgeDrag(V, V + 3000, 50_000, 100, 'upper')).toBe(2700);
    expect(filterFromEdgeDrag(V, V + 300, 50_000, 100, 'upper')).toBe(200);
    expect(filterFromEdgeDrag(V, V - 5000, 50_000, 100, 'upper')).toBe(200);
    expect(filterFromEdgeDrag(V, V + 900_000, 50_000, 100, 'upper')).toBe(50_000);
  });
  it('LSB mirrors USB', () => {
    expect(filterFromEdgeDrag(V, V - 3000, 50_000, 100, 'lower')).toBe(2700);
    expect(filterFromEdgeDrag(V, V + 5000, 50_000, 100, 'lower')).toBe(200);
  });
  it('a drag to the edge a passband shows gives back the same width', () => {
    for (const side of ['upper', 'lower', 'centred'] as const) {
      const [lo, hi] = passbandEdges(V, 2400, side);
      const edge = side === 'lower' ? lo : hi;
      expect(filterFromEdgeDrag(V, edge, 50_000, 100, side)).toBe(2400);
    }
  });
});

describe('hit testing', () => {
  // Wide filter so edges are far apart: 12 kHz = 120 px
  it('centred behaviour is unchanged', () => {
    expect(hitTest(440, V, 12_000, view, W)).toBe('low-edge');
    expect(hitTest(560, V, 12_000, view, W)).toBe('high-edge');
    expect(hitTest(500, V, 12_000, view, W)).toBe('vfo');
  });
  it('USB: outer (high) edge is a handle, the inner edge is not, the carrier line grabs the VFO', () => {
    const xInner = hzToX(V + 300, view, W);
    const xOuter = hzToX(V + 300 + 12_000, view, W);
    expect(hitTest(xOuter, V, 12_000, view, W, 6, 'upper')).toBe('high-edge');
    expect(hitTest(xInner, V, 12_000, view, W, 6, 'upper')).toBe('vfo');
    expect(hitTest(500, V, 12_000, view, W, 6, 'upper')).toBe('vfo');
    // Below the carrier there is no passband
    expect(hitTest(440, V, 12_000, view, W, 6, 'upper')).toBe('none');
  });
  it('LSB: outer (low) edge is the handle', () => {
    const xOuter = hzToX(V - 300 - 12_000, view, W);
    expect(hitTest(xOuter, V, 12_000, view, W, 6, 'lower')).toBe('low-edge');
    expect(hitTest(hzToX(V - 300, view, W), V, 12_000, view, W, 6, 'lower')).toBe('vfo');
    expect(hitTest(560, V, 12_000, view, W, 6, 'lower')).toBe('none');
  });
  it('a narrow SSB filter grabs the VFO rather than an edge', () => {
    expect(hitTest(hzToX(V + 300 + 500, view, W), V, 500, view, W, 6, 'upper')).toBe('vfo');
  });
});

describe('frequency under the pointer', () => {
  it('maps pixel to frequency and holds inside the view', () => {
    expect(pointerHz(500, view, W)).toBe(V);
    expect(pointerHz(0, view, W)).toBe(V - 50_000);
    expect(pointerHz(250, view, W)).toBe(V - 25_000);
    expect(pointerHz(-40, view, W)).toBe(V - 50_000);
    expect(pointerHz(1200, view, W)).toBe(V + 50_000);
  });
});

describe('trace level look-up', () => {
  const trace = Float32Array.from([-100, -80, -60, -40]);
  const v4 = { centerHz: 1000, spanHz: 400 }; // bin centres at 850, 950, 1050, 1150 Hz... shifted by the 800 start: 850,950,1050,1150
  it('returns the bin value at a bin centre and interpolates between', () => {
    expect(levelAt(trace, 850, v4)).toBeCloseTo(-100, 5);
    expect(levelAt(trace, 950, v4)).toBeCloseTo(-80, 5);
    expect(levelAt(trace, 900, v4)).toBeCloseTo(-90, 5);
    expect(levelAt(trace, 1100, v4)).toBeCloseTo(-50, 5);
  });
  it('holds the end bins inside the half-bin margins', () => {
    expect(levelAt(trace, 800, v4)).toBe(-100);
    expect(levelAt(trace, 1200, v4)).toBe(-40);
  });
  it('is null outside the view or for an empty trace', () => {
    expect(levelAt(trace, 799, v4)).toBeNull();
    expect(levelAt(trace, 1201, v4)).toBeNull();
    expect(levelAt(new Float32Array(0), 1000, v4)).toBeNull();
  });
});

describe('cursor labels', () => {
  it('frequency digits follow the span', () => {
    expect(formatCursorFrequency(7_074_123, 2_000_000)).toBe('7.074 MHz');
    expect(formatCursorFrequency(7_074_123, 250_000)).toBe('7.0741 MHz');
    expect(formatCursorFrequency(7_074_123, 50_000)).toBe('7.07412 MHz');
    expect(formatCursorFrequency(7_074_123, 5_000)).toBe('7.074123 MHz');
  });
  it('age reads in seconds then minutes', () => {
    expect(formatAge(0.2)).toBe('0 s ago');
    expect(formatAge(4.4)).toBe('4 s ago');
    expect(formatAge(65)).toBe('1 m 05 s ago');
    expect(formatAge(-3)).toBe('0 s ago');
  });
  it('row age comes from the row time, null when the row has none', () => {
    const times = [10_000, 9_000, 8_000];
    expect(rowAgeS(times, 0, 10_500)).toBeCloseTo(0.5, 5);
    expect(rowAgeS(times, 2.7, 10_500)).toBeCloseTo(2.5, 5);
    expect(rowAgeS(times, 3, 10_500)).toBeNull();
    expect(rowAgeS([], 0, 10_500)).toBeNull();
  });
});

describe('passband geometry per receiver', () => {
  it('draws the sideband from the carrier for the prototype receiver, from 300 Hz for the engine', () => {
    expect(passbandEdges(V, 2700, 'upper', 0)).toEqual([V, V + 2700]);
    expect(passbandEdges(V, 2700, 'lower', 0)).toEqual([V - 2700, V]);
    expect(passbandEdges(V, 2700, 'upper')).toEqual([V + 300, V + 3000]);
    expect(filterFromEdgeDrag(V, V + 2500, 10_000, 100, 'upper', 0)).toBe(2500);
    expect(filterFromEdgeDrag(V, V + 2500, 10_000, 100, 'upper')).toBe(2200);
    // The carrier line grabs the VFO when the passband starts on it
    expect(hitTest(hzToX(V, view, W), V, 2700, view, W, 6, 'upper', 0)).toBe('vfo');
  });

  it('each source reports its own side and gap: CW is USB on the prototype and centred in the engine', () => {
    const engine = new SdrEngine({} as never);
    const proto = new RealReceiver({} as never);
    expect(engine.passbandSide('USB')).toEqual({ side: 'upper', offsetHz: 300 });
    expect(engine.passbandSide('CW').side).toBe('centred');
    expect(engine.passbandSide('LSB').side).toBe('lower');
    expect(proto.passbandSide('USB')).toEqual({ side: 'upper', offsetHz: 0 });
    expect(proto.passbandSide('CW')).toEqual({ side: 'upper', offsetHz: 0 });
    expect(proto.passbandSide('LSB')).toEqual({ side: 'lower', offsetHz: 0 });
    expect(proto.passbandSide('AM').side).toBe('centred');
  });
});
