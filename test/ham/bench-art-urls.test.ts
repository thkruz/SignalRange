import fs from 'node:fs';
import path from 'node:path';
import type { PortDef } from '@app/ham/ham-types';
import { ART_FOR_KIND, ART_PATH, artKeyFor, EQUIPMENT_ART, type EquipmentArt } from '@app/ham/ui/bench/bench-art';
import { afterEach, describe, expect, it, vi } from 'vitest';

const benchDir = path.resolve(__dirname, '../../public', `.${ART_PATH}`);
// The webp art is gitignored (it lives in R2); a checkout without it skips the on-disk checks
const hasArt = fs.existsSync(benchDir);

const CDN = 'https://assets.example.test';

/** Bench pictures plus their close-up pictures */
const allArt = (): [string, EquipmentArt][] =>
  Object.entries(EQUIPMENT_ART).flatMap(([name, art]): [string, EquipmentArt][] =>
    art.closeup
      ? [
          [name, art],
          [`${name}.closeup`, art.closeup],
        ]
      : [[name, art]]
  );

describe('bench art URLs on the assets host', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('every bench art src starts with PUBLIC_ASSETS_BASE_URL (production serves the art from R2)', async () => {
    vi.stubEnv('PUBLIC_ASSETS_BASE_URL', CDN);
    vi.resetModules();
    const art = await import('@app/ham/ui/bench/bench-art');
    const entries = Object.entries(art.EQUIPMENT_ART);
    expect(entries.length).toBeGreaterThan(0);
    // Compare the parsed origin, not a string prefix: "https://assets.example.test.evil.com" must not pass
    const cdnOrigin = new URL(CDN).origin;
    for (const [name, picture] of entries) expect(new URL(picture.src).origin, name).toBe(cdnOrigin);
  });

  it('the transceiver face art (trx-face.webp) goes through the assets host too', async () => {
    vi.stubEnv('PUBLIC_ASSETS_BASE_URL', CDN);
    vi.resetModules();
    const { faceArtUrl } = await import('@app/ham/ui/panels/radio-front-panel');
    expect(faceArtUrl()).toBe(`${CDN}/assets/campaigns/home-sdr/bench/trx-face.webp`);
  });
});

describe('bench art URLs', () => {
  it('every art src is the art folder plus a .webp name, served under /assets', () => {
    for (const [name, art] of allArt()) {
      expect(art.src, name).toContain(ART_PATH);
      expect(art.src, name).toMatch(/\.webp$/u);
    }
  });

  it('every device kind with art points at a defined picture', () => {
    for (const [kind, key] of Object.entries(ART_FOR_KIND)) expect(EQUIPMENT_ART[key], kind).toBeDefined();
  });

  it.skipIf(!hasArt)('every art src resolves to a real webp in public/ (the USB SDR image included)', () => {
    for (const [name, art] of allArt()) {
      const file = path.join(benchDir, art.src.slice(art.src.indexOf(ART_PATH) + ART_PATH.length));
      expect(fs.existsSync(file), `${name}: ${file}`).toBe(true);
      const head = fs.readFileSync(file).subarray(0, 12);
      expect(head.subarray(0, 4).toString('latin1'), name).toBe('RIFF');
      expect(head.subarray(8, 12).toString('latin1'), name).toBe('WEBP');
    }
  });

  it('the USB SDR picture is registered and used for sdr devices', () => {
    expect(ART_FOR_KIND.sdr).toBe('sdr');
    expect(EQUIPMENT_ART.sdr.src).toContain(`${ART_PATH}sdr-photo.webp`);
  });

  it('the ground-plane picture is only for quarter-wave verticals, the adapter picture only for SMA plug to UHF jack', () => {
    const rf = (id: string, family: PortDef['family'], gender: PortDef['gender']): PortDef => ({ id, label: id, family, gender, role: 'rf' });
    expect(artKeyFor({ kind: 'antenna', antenna: { kind: 'quarter-wave-vertical' } }, [rf('in', 'UHF', 'jack')])).toBe('groundPlane');
    expect(artKeyFor({ kind: 'antenna', antenna: { kind: 'dual-band-yagi' } }, [rf('in', 'UHF', 'jack')])).toBeNull();
    expect(artKeyFor({ kind: 'antenna', antenna: { kind: 'quarter-wave-vertical' } }, [rf('in', 'SMA', 'plug')])).toBeNull();
    expect(artKeyFor({ kind: 'adapter' }, [rf('a', 'SMA', 'plug'), rf('b', 'UHF', 'jack')])).toBe('adapterSmaUhf');
    expect(artKeyFor({ kind: 'adapter' }, [rf('a', 'UHF', 'jack'), rf('b', 'UHF', 'jack')])).toBeNull();
    expect(artKeyFor({ kind: 'sdr' }, [])).toBe('sdr');
  });
});
