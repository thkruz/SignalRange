/**
 * @file experiment-public - The public metadata file a companion app reads
 * @description Used by scripts/experiments/export-public.mts and its test, so the exported file and
 * the manifest cannot drift apart.
 */

import { experimentRegistry } from './experiment-registry';

/** Stable JSON (two-space indent, trailing newline) of the public experiment metadata */
export function serializePublicExperimentMetadata(): string {
  return `${JSON.stringify(experimentRegistry().publicMetadata(), null, 2)}\n`;
}
