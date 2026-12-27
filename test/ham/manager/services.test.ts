import { afterEach, describe, expect, it } from 'vitest';
import * as C from '../../../src/ham/ham-conditions';
import { HamStationManager } from '../../../src/ham/ham-station-manager';
import type { SatGeometry } from '../../../src/ham/ops/satellite-link';
import { baseConfig, baseConnections, baseDevices, conn, harness, packetConfig } from './harness';

afterEach(() => HamStationManager.destroy());

describe('HamStationManager packet', () => {
  it('a wrong input device fails to connect; fixing it connects and a sent frame is acked', () => {
    const h = harness(packetConfig());
    h.m.act({ type: 'packet.connect' });
    h.advance(20);
    expect(h.m.packetState()?.link).not.toBe('connected');
    h.actOk({ type: 'packet.config', patch: { audio: { inputDevice: 'interface' } } });
    h.actOk({ type: 'packet.connect' });
    h.advance(5);
    expect(h.m.packetState()?.link).toBe('connected');
    h.actOk({ type: 'packet.injectCorruption' });
    h.actOk({ type: 'packet.send', text: 'Bench test message' });
    h.advance(30);
    expect(C.evaluateWith(C.packetAcked({ retried: true }), h.m)).toBe(true);
  });
});

describe('HamStationManager satellite', () => {
  const geometry: SatGeometry = { az: 90, el: 40, rangeKm: 900, dopplerFactor: 1.000023, isAboveHorizon: true };
  const satellite = {
    satelliteNoradId: 99001,
    id: 'cubehop',
    name: 'CUBEHOP',
    uplinkMHz: 435.9,
    downlinkMHz: 145.9,
    accessToneHz: 67.0,
    uplinkWindowHz: 7000,
    downlinkErpDbm: 30,
    groundStation: { id: 'gs', callsign: 'W0SRC', name: 'Sam', grid: 'EN34', position: { xKm: 200, yKm: 0, heightM: 20 }, replyDelayS: 2 },
  };

  it('an uncorrected uplink misses the window; a Doppler-corrected one is relayed', () => {
    // A dual-band Yagi on the mobile, as a satellite station uses: the bench's 2 m vertical folds the radio back to
    // about 1 W at 70 cm, which a 0 dBi satellite antenna at 900 km does not hear (phase 51 HAM-SATLINK-01)
    const devices = baseDevices().map((d) => (d.id === 'mob-ant' ? { ...d, label: 'Dual-band Yagi', antenna: { kind: 'dual-band-yagi' as const } } : d));
    const h = harness(baseConfig({ satellite, devices }), { geometry: () => geometry });
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: 435.9, txToneHz: 67 } });
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'cq' }, holdS: 2 });
    h.advance(3);
    expect(h.m.events('sat:out-of-window').length).toBe(1);
    const corrected = Math.round((435.9 / geometry.dopplerFactor) * 1e5) / 1e5;
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: corrected } });
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'cq' }, holdS: 2 });
    h.advance(3);
    expect(h.m.events('sat:relayed').length).toBe(1);
  });

  it('the satellite hears with its own antenna, not a +12 dB allowance (phase 51 HAM-SATLINK-01)', () => {
    // Bench 2 m vertical on 70 cm: the radio folds back to 13 dBm EIRP (txOk event). By hand at 900 km:
    // FSPL 32.44 + 20 log 435.89 + 20 log 900 = 144.31 dB; 0 dBi satellite antenna; floor kTB(290 K) + 2 dB NF in the
    // FM channel ~ -131 dBm, so SNR ~ 0 dB: not intelligible. The old +12 dB put it at ~12 dB and relayed it.
    const h = harness(baseConfig({ satellite }), { geometry: () => geometry });
    const corrected = Math.round((435.9 / geometry.dopplerFactor) * 1e5) / 1e5;
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: corrected, txToneHz: 67 } });
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'cq' }, holdS: 2 });
    h.advance(3);
    expect(h.m.events('sat:weak').length).toBe(1);
    expect(h.m.events('sat:relayed').length).toBe(0);
  });

  it('nothing reaches the satellite below the horizon', () => {
    const h = harness(baseConfig({ satellite }), { geometry: () => ({ ...geometry, el: -5, isAboveHorizon: false }) });
    h.actOk({ type: 'radio.set', deviceId: 'mobile', patch: { vfoMHz: 435.9, txToneHz: 67 } });
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'cq' }, holdS: 2 });
    h.advance(3);
    expect(h.m.eventsWithPrefix('sat:relayed').length).toBe(0);
  });
});

describe('HamStationManager HF', () => {
  function hfConfig(defaultCondition: 'open' | 'closed', txPowerW = 50) {
    const devices = [
      ...baseDevices(),
      {
        id: 'hf',
        kind: 'hf-rig' as const,
        label: 'Loaner HF rig',
        location: 'bench',
        profileId: 'loaner-hf',
        powered: true,
        radio: { vfoMHz: 28.4, mode: 'USB' as const, txPowerW },
      },
      {
        id: 'hf-coax',
        kind: 'coax' as const,
        label: 'HF feed',
        location: 'bench',
        coax: {
          type: 'rg8x' as const,
          length: 10,
          unit: 'm' as const,
          endA: { family: 'BNC' as const, gender: 'plug' as const },
          endB: { family: 'UHF' as const, gender: 'plug' as const },
        },
      },
      { id: 'hf-dipole', kind: 'antenna' as const, label: '10 m dipole', location: 'bench', antenna: { kind: 'ten-meter-dipole' as const } },
    ];
    return baseConfig({
      devices,
      connections: [...baseConnections(), conn('h1', 'hf', 'ant', 'hf-coax', 'a'), conn('h2', 'hf-coax', 'b', 'hf-dipole', 'in')],
      hf: {
        schedule: [],
        defaultCondition,
        stations: [{ id: 'dx', callsign: 'W0DXQ', name: 'Ann', grid: 'EM38', position: { xKm: 2000, yKm: 0, heightM: 12 }, freqMHz: 28.4, erpDbm: 50, replyDelayS: 2 }],
      },
    });
  }

  it('an open band answers a USB call; a closed band does not', () => {
    const open = harness(hfConfig('open'));
    open.actOk({ type: 'ptt', deviceId: 'hf', intent: { kind: 'cq' }, holdS: 3 });
    open.advance(10);
    expect(open.m.getReception('dx').length).toBeGreaterThan(0);
    HamStationManager.destroy();
    const closed = harness(hfConfig('closed'));
    closed.actOk({ type: 'ptt', deviceId: 'hf', intent: { kind: 'cq' }, holdS: 3 });
    closed.advance(10);
    expect(closed.m.getReception('dx').length).toBe(0);
  });

  it('a call that is too weak says why nobody answers', () => {
    const say = (txPowerW: number) => {
      const h = harness(hfConfig('open', txPowerW));
      const message = h.actOk({ type: 'ptt', deviceId: 'hf', intent: { kind: 'cq' }, holdS: 3 }).message;
      HamStationManager.destroy();
      return message;
    };
    expect(say(0.05)).toContain('too weak at the other station');
    expect(say(50)).not.toContain('too weak');
  });
});

describe('HamStationManager net', () => {
  const MSG = 'Quincy Xavier requests two hundred zinc bolts delivered Thursday';
  const net = {
    freqMHz: 146.55,
    ncs: { id: 'ncs', callsign: 'W0SRC', name: 'Sam', position: { xKm: 2, yKm: 2, heightM: 10 }, erpDbm: 40 },
    receiver: { id: 'rcv', callsign: 'KD2XQZ', name: 'Riley', position: { xKm: 3, yKm: 1, heightM: 10 }, erpDbm: 40 },
    openingS: 10,
    outage: { startsAtS: 600, fallbackMHz: 146.52 },
    message: MSG,
  };

  it('checks in, hears the assignment, and the readback catches a wrong word', () => {
    const h = harness(baseConfig({ net }));
    h.advance(30);
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'net-checkin' }, holdS: 3 });
    h.advance(60);
    expect(C.evaluateWith(C.netCheckedIn(), h.m)).toBe(true);
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'message', text: MSG.replace('Thursday', 'Friday') }, holdS: 5 });
    h.advance(30);
    expect(C.evaluateWith(C.netReadback(), h.m)).toBe(true);
    expect(C.evaluateWith(C.netMessageExact(), h.m)).toBe(false);
    h.actOk({ type: 'ptt', deviceId: 'mobile', intent: { kind: 'message', text: MSG }, holdS: 5 });
    h.advance(30);
    expect(C.evaluateWith(C.netMessageExact(), h.m)).toBe(true);
  });
});
