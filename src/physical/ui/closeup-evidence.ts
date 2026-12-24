/**
 * @file closeup-evidence - Which faults a close-up shows and what it calls out (WP14)
 * @description A fault is present whether or not it was found: the 3D view draws it. A callout (ring plus a
 * short label) is drawn only after an observation revealed that fact. Seat faults on the power strip have
 * nothing to see, so their reveal is the callout alone.
 */

import { faultsFor } from '@app/campaigns/frontline/closeup-faults';
import type { PhysicalPlantManager } from '@app/physical/physical-plant-manager';
import type { CloseupDef, CloseupFault, SiteShape } from './site-types';

export interface ActiveFault {
  fault: CloseupFault;
  /** Plant target the layer matched (the cable for cable layers) */
  target: string;
  /** Damage kind for cable layers */
  kind?: string;
}

export interface EvidenceCallout {
  key: string;
  /** Image-relative ring centre */
  x: number;
  y: number;
  text: string;
}

/** Faults of a close-up that are present right now */
export function activeFaults(plant: PhysicalPlantManager, def: CloseupDef): ActiveFault[] {
  return faultsFor(def).flatMap((fault) => {
    const hit = matchFault_(plant, fault);

    return hit ? [{ fault, ...hit }] : [];
  });
}

function matchFault_(plant: PhysicalPlantManager, fault: CloseupFault): { target: string; kind?: string } | null {
  const p = fault.present;
  switch (p.type) {
    case 'connector': {
      const state = plant.getConnectorState(p.target);

      return state && state[p.fault] >= p.min ? { target: p.target } : null;
    }
    case 'cable':
      for (const target of p.targets) {
        const kind = plant.getCableState(target)?.damage?.kind;
        if (kind && (p.kinds as string[]).includes(kind)) {
          return { target, kind };
        }
      }

      return null;
    case 'part-fault':
      return plant.isFaultActive(p.target, p.fault) ? { target: p.target } : null;
    case 'unlit':
      return plant.getPartState(p.target)?.lit === false ? { target: p.target } : null;
    default:
      return null;
  }
}

const centre_ = (shape: SiteShape): [number, number] => {
  if (shape.kind === 'rect') {
    return [shape.x + shape.w / 2, shape.y + shape.h / 2];
  }
  // An outline on the 3D site has its mark in the middle, on the plug itself and not on its cord
  const mark = shape.kind === 'path' && shape.width === 0 ? shape.points[Math.floor(shape.points.length / 2)] : undefined;
  if (mark) {
    return [mark[0], mark[1]];
  }
  const n = shape.points.length || 1;

  return [shape.points.reduce((a, q) => a + q[0], 0) / n, shape.points.reduce((a, q) => a + q[1], 0) / n];
};

/** Callouts for every revealed fact of this close-up. `xray` (the trainer toggle) counts everything as revealed. `locate` finds a fault in the 3D scene (null: out of the picture). */
export function evidenceCallouts(plant: PhysicalPlantManager, def: CloseupDef, xray: boolean, locate: (active: ActiveFault) => [number, number] | null): EvidenceCallout[] {
  const out: EvidenceCallout[] = [];
  const seen = (target: string, fact: string): boolean => xray || plant.isFactRevealed(target, fact);
  const covered = new Set<string>();

  for (const active of activeFaults(plant, def)) {
    const c = active.fault.callout;
    if (!c) {
      continue;
    }
    covered.add(`${active.target}|${c.fact}`);
    if (seen(active.target, c.fact)) {
      const text = typeof c.text === 'string' ? c.text : (c.text[active.kind ?? ''] ?? '');
      const at = locate(active);
      if (text && at) {
        out.push({ key: active.fault.id, x: at[0], y: at[1], text });
      }
    }
  }

  const connectors: Array<{ id: string; target: string; at: [number, number] }> = [
    ...def.probes.map((q) => ({ id: q.id, target: q.target, at: [q.x, q.y] as [number, number] })),
    ...def.regions.filter((r) => plant.getConnectorState(r.target)).map((r) => ({ id: r.id, target: r.target, at: centre_(r.shape) })),
  ];
  for (const { id, target, at } of connectors) {
    const state = plant.getConnectorState(target);
    if (!state) {
      continue;
    }
    const add = (fact: string, text: string): void => {
      if (seen(target, fact)) {
        out.push({ key: `${id}:${fact}`, x: at[0], y: at[1], text });
      }
    };
    if (state.seated !== 'full') {
      add('seat', state.seated === 'out' ? 'Plug pulled out of its socket' : 'Plug not fully home');
    }
    if (state.bentPin) {
      add('bent-pin', 'A pin is bent over');
    }
    if (state.corrosion > 0 && !covered.has(`${target}|corrosion`)) {
      add('corrosion', 'Corrosion on the contacts');
    }
    if (state.moisture > 0 && !covered.has(`${target}|moisture`)) {
      add('moisture', 'Water at the connector');
    }
    if (state.sealed) {
      add('moisture', 'Sealed against water');
    }
  }

  return out;
}
