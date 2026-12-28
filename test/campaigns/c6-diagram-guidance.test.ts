import { frontlineScenarios } from '@app/campaigns/frontline/scenarios';
import { buildServicePathDiagram } from '@app/physical/service-path-diagram';
import { expect, it } from 'vitest';

for (const mission of frontlineScenarios) {
  const rows = mission.objectives.flatMap((o) => o.conditions).filter((c) => c.id?.startsWith('c6:diagramSelection:'));
  if (!rows.length) continue;
  it(`names every required diagram tile in ${mission.id}`, () => {
    const plant = mission.settings.physicalPlant!;
    const parts = [...plant.parts, ...plant.connectors, ...plant.cables];
    const nodes = buildServicePathDiagram(plant, (id) => parts.find((p) => p.id === id)?.label ?? id).lanes.flatMap((l) => l.nodes);
    for (const row of rows) {
      expect(row.where).toBe('Documents > Wiring diagram');
      expect(row.diagramSelection?.include.length).toBeGreaterThan(0);
      for (const id of row.diagramSelection!.include) {
        const node = nodes.find((n) => n.id === id);
        expect(node, id).toBeDefined();
        expect(row.description).toContain(node!.label);
      }
    }
  });
}
