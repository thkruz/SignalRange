import '../helpers/all-campaigns';
import { resolveRequiresChange } from '@app/objectives/condition-semantics';
import { SCENARIOS } from '@app/scenario-manager';
import { describe, expect, it } from 'vitest';

/**
 * A row that needs a fresh change never ticks when the station already stands there.
 * The player would have to mute a transmitter only to unmute it again.
 */
describe('a step that asks to unmute the BUC finds it muted', () => {
  const rows = SCENARIOS.filter((s) => /^nats-/u.test(s.id)).flatMap((scenario) => {
    const objectives = scenario.objectives ?? [];
    const needsChange = resolveRequiresChange(objectives);

    return objectives.flatMap((objective, index) =>
      objective.conditions
        .filter((c) => c.type === 'buc-unmuted' && needsChange.get(c))
        .map(() => {
          const station = scenario.settings.groundStations?.find((g) => g.id === objective.groundStation);
          const mutedBefore = objectives.slice(0, index).some((o) => o.groundStation === objective.groundStation && o.conditions.some((c) => c.type === 'buc-muted'));

          return { name: `${scenario.id} ${objective.id}`, startsMuted: station?.rfFrontEnds[0].buc?.isMuted === true, mutedBefore };
        })
    );
  });

  it('covers the missions', () => expect(rows.length).toBeGreaterThanOrEqual(14));

  it.each(rows)('$name', ({ startsMuted, mutedBefore }) => {
    expect(startsMuted || mutedBefore).toBe(true);
  });
});

it('C1 mission 12 only checks what the transfer has already changed', () => {
  const mission = SCENARIOS.find((s) => s.id === 'nats-scenario12');
  const objectives = mission?.objectives ?? [];
  const needsChange = resolveRequiresChange(objectives);
  const rows = objectives.find((o) => o.id === 'verify-handover-success')?.conditions.filter((c) => c.type === 'buc-unmuted' || c.type === 'hpa-enabled') ?? [];
  expect(rows).toHaveLength(2);
  expect(rows.filter((c) => needsChange.get(c))).toEqual([]);
});
