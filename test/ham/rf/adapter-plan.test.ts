import { describe, expect, it } from 'vitest';
import type { PortDef } from '../../../src/ham/ham-types';
import { planAdapter } from '../../../src/ham/rf/adapter-plan';

const rf = (family: PortDef['family'], gender: PortDef['gender']): PortDef => ({ id: 'p', label: 'p', family, gender, role: 'rf' });

describe('planAdapter', () => {
  it('needs nothing when the ports mate', () => {
    expect(planAdapter(rf('UHF', 'jack'), rf('UHF', 'plug'))).toEqual({ ok: true, adapters: [] });
  });

  it('plans an SMA to UHF adapter, side A mating the first port', () => {
    const p = planAdapter(rf('SMA', 'jack'), rf('UHF', 'plug'));
    expect(p.ok && p.adapters[0]).toMatchObject({ a: { family: 'SMA', gender: 'plug' }, b: { family: 'UHF', gender: 'jack' } });
  });

  it('plans a gender changer for two plugs of one family', () => {
    const p = planAdapter(rf('UHF', 'plug'), rf('UHF', 'plug'));
    expect(p.ok && p.adapters[0].label).toContain('gender changer');
  });

  it('refuses USB to RF with a reason', () => {
    const usb: PortDef = { id: 'u', label: 'u', family: 'USB-A', gender: 'plug', role: 'usb-device' };
    const p = planAdapter(usb, rf('UHF', 'jack'));
    expect(p.ok).toBe(false);
    expect(!p.ok && p.reason).toMatch(/USB-A/u);
  });

  it('refuses when adapters are off but still allows a direct mating', () => {
    const p = planAdapter(rf('SMA', 'jack'), rf('UHF', 'plug'), 'off');
    expect(!p.ok && p.code).toBe('adapters-off');
    expect(planAdapter(rf('UHF', 'jack'), rf('UHF', 'plug'), 'off').ok).toBe(true);
  });

  it('flags offer mode', () => {
    const p = planAdapter(rf('SMA', 'jack'), rf('UHF', 'plug'), 'offer');
    expect(p.ok && 'offerOnly' in p && p.offerOnly).toBe(true);
  });
});
