import { hamTechScenarios } from '@app/campaigns/ham-sdr/tech';
import { hamTechS01Data } from '@app/campaigns/ham-sdr/tech/s01-first-signal';
import { describe, expect, it } from 'vitest';

const BRIEF = 'review-mission-brief';
const byId = (id: string) => {
  const scenario = hamTechScenarios.find((s) => s.id === id);

  if (!scenario) throw new Error(`no scenario ${id}`);

  return scenario;
};

describe('C3 staged hints (#370)', () => {
  it.each(['s05', 's06', 's07', 's08', 's09', 's10', 's11'])('%s: every objective has 2 or 3 stages and no hint is an orphan', (n) => {
    const { objectives, settings } = byId(`ham-tech-${n}`);
    const hints = settings.hamStation?.hints ?? {};
    const ids = objectives.map((o) => o.id).filter((id) => id !== BRIEF);

    expect(Object.keys(hints).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      expect(Array.isArray(hints[id]), id).toBe(true);
      expect([2, 3], id).toContain(hints[id].length);
    }
  });

  it('calls the book by its name in every hint', () => {
    for (const s of hamTechScenarios) expect(JSON.stringify(s.settings.hamStation?.hints ?? {}), s.id).not.toContain('Notebook');
  });
});

describe('C3 row places (#322)', () => {
  const rows = (id: string) => byId(id).objectives.flatMap((o) => o.conditions.filter((c) => !c.hidden && c.type !== 'status-check'));

  it.each(hamTechScenarios.map((s) => s.id))('%s: every row says where it is done', (id) => {
    for (const c of rows(id)) {
      expect(c.where, c.description).toBeTruthy();
      expect(c.where, c.description).not.toMatch(/undefined|^on the bench$|^the plugs on the bench$/u);
    }
  });

  it('a worksheet row points at the Logbook on the tray', () => {
    const sheets = hamTechScenarios.flatMap((s) => rows(s.id)).filter((c) => c.id?.startsWith('c3:worksheet') && c.where === 'Logbook > Worksheets');

    expect(sheets.length).toBeGreaterThan(30);
    expect(sheets.every((c) => c.locate === 'kit:logbook')).toBe(true);
  });

  it('names the thing and its command', () => {
    const where = (id: string, start: string) => rows(id).find((c) => c.id?.startsWith(start))?.where;

    expect(where('ham-tech-s06', 'c3:swrReading')).toBe('Directional wattmeter and SWR meter > Read');
    expect(where('ham-tech-s06', 'c3:measured')).toBe('Long feed line (15 m) > Continuity test');
    expect(where('ham-tech-s05', 'c3:event:calibrate')).toBe('Antenna analyzer > Use');
    expect(where('ham-tech-s08', 'c3:measuredContrast')).toBe('laptop > SignalBench');
    expect(where('ham-tech-s09', 'c3:packetDecoded')).toBe('laptop > Packet terminal');
  });

  it('a row keeps the place it was written with', () => {
    const written = hamTechS01Data.objectives.flatMap((o) => o.conditions).filter((c) => c.where);
    const played = rows('ham-tech-s01');

    for (const c of written) expect(played.find((p) => p.description === c.description)?.where).toBe(c.where);
  });
});
