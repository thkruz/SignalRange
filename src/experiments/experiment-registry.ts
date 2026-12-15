/**
 * @file experiment-registry - Look up an experiment by the code a learner typed
 */

import { normalizeExperimentCode } from './experiment-code';
import { ACTIVE_EXPERIMENTS, RETIRED_EXPERIMENT_CODES } from './experiment-manifest';
import type { ExperimentDefinition, RetiredExperimentCode } from './experiment-types';

export type ExperimentLookup =
  | { status: 'found'; code: string; experiment: ExperimentDefinition }
  | { status: 'invalid'; reason: 'empty' | 'length' | 'characters'; message: string }
  | { status: 'unknown'; code: string; message: string }
  | { status: 'retired'; code: string; retired: RetiredExperimentCode; message: string }
  | { status: 'unsupported-revision'; code: string; experiment: ExperimentDefinition; requestedRevision: number; message: string };

/** Public metadata entry, the shape copied into the companion app */
export interface PublicExperimentEntry {
  id: string;
  code: string;
  revision: number;
  title: string;
  labId: string;
}

export interface PublicExperimentMetadata {
  schemaVersion: number;
  experiments: PublicExperimentEntry[];
}

const REFRESH_HINT = 'If the code is new, refresh this page to load the latest version of SignalRange, then try again.';

function deepFreeze_<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze_(child);
    }
  }

  return value;
}

export class ExperimentRegistry {
  private readonly byCode_ = new Map<string, ExperimentDefinition>();
  private readonly byId_ = new Map<string, ExperimentDefinition>();
  private readonly retired_ = new Map<string, RetiredExperimentCode>();

  constructor(
    readonly active: readonly ExperimentDefinition[],
    readonly retired: readonly RetiredExperimentCode[]
  ) {
    for (const r of retired) {
      if (this.retired_.has(r.code)) {
        throw new Error(`Retired experiment code ${r.code} listed twice`);
      }
      this.retired_.set(r.code, r);
    }
    for (const def of active) {
      const norm = normalizeExperimentCode(def.code);
      if (!norm.ok || norm.code !== def.code) {
        throw new Error(`Experiment ${def.id} has a malformed code "${def.code}"`);
      }
      if (this.byCode_.has(def.code) || this.retired_.has(def.code)) {
        throw new Error(`Experiment code ${def.code} is already used`);
      }
      if (this.byId_.has(def.id)) {
        throw new Error(`Experiment id ${def.id} is listed twice`);
      }
      // Authored definitions are read-only: a session copies from them, never writes into them
      deepFreeze_(def);
      this.byCode_.set(def.code, def);
      this.byId_.set(def.id, def);
    }
  }

  getById(id: string): ExperimentDefinition | null {
    return this.byId_.get(id) ?? null;
  }

  /**
   * Resolve a typed or pasted code. `revision` (from a companion-app link) asks for a specific
   * authored revision: a newer one than this build carries means the page is out of date.
   */
  lookup(raw: string, revision?: number): ExperimentLookup {
    const norm = normalizeExperimentCode(raw);

    if (norm.ok === false) {
      return { status: 'invalid', reason: norm.reason, message: norm.message };
    }

    const { code } = norm;
    const retired = this.retired_.get(code);

    if (retired) {
      return { status: 'retired', code, retired, message: `Experiment ${code} has been retired. ${retired.note}` };
    }

    const experiment = this.byCode_.get(code);

    if (!experiment) {
      return { status: 'unknown', code, message: `No experiment uses the code ${code}. Check each character. ${REFRESH_HINT}` };
    }

    if (revision !== undefined && Number.isFinite(revision) && revision > experiment.revision) {
      return {
        status: 'unsupported-revision',
        code,
        experiment,
        requestedRevision: revision,
        message: `Your companion app expects a newer version of "${experiment.title}" (revision ${revision}; this page has revision ${experiment.revision}). Refresh this page to load the latest version of SignalRange.`,
      };
    }

    return { status: 'found', code, experiment };
  }

  publicMetadata(): PublicExperimentMetadata {
    const schemaVersion = Math.max(1, ...this.active.filter((e) => !e.unlisted).map((e) => e.schemaVersion));

    return {
      schemaVersion,
      experiments: this.active.filter((e) => !e.unlisted).map((e) => ({ id: e.id, code: e.code, revision: e.revision, title: e.title, labId: e.labId })),
    };
  }
}

let defaultRegistry_: ExperimentRegistry | null = null;

/** The registry built from the manifest */
export function experimentRegistry(): ExperimentRegistry {
  defaultRegistry_ ??= new ExperimentRegistry(ACTIVE_EXPERIMENTS, RETIRED_EXPERIMENT_CODES);

  return defaultRegistry_;
}
