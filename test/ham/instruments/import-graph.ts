import { builtinModules } from 'node:module';
import path from 'node:path';

export type ReadSource = (file: string) => string | undefined;

const FORBIDDEN_PATH = [/[\\/]src[\\/]ham[\\/]hardware[\\/]/u, /[\\/]src[\\/]sdr[\\/]/u, /iq-sources/u];
const FORBIDDEN_NAME = /(?:^|[\\/._-])(?:usb|serial|hid|webusb|webserial|webhid)(?:[\\/._-]|$)/iu;
const ALIASES: ReadonlyArray<readonly [string, string]> = [['@rftk/network', 'lib/rftk/packages/network/src/index.ts']];
const STATIC = /\b(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]/gu;
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/gu;

export interface GraphResult {
  readonly visited: readonly string[];
  readonly violations: readonly string[];
}

const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');

/** Specifiers of runtime imports (type-only imports are erased by the compiler and never execute). */
export function runtimeSpecifiers(source: string): string[] {
  const src = stripComments(source);
  const out: string[] = [];
  for (const m of src.matchAll(STATIC)) {
    if (!m[1]) {
      out.push(m[2] as string);
    }
  }
  for (const m of src.matchAll(DYNAMIC)) {
    out.push(m[1] as string);
  }
  return out;
}

function resolveFile(root: string, from: string, spec: string, read: ReadSource): string | undefined {
  const alias = ALIASES.find(([a]) => a === spec);
  const base = alias ? path.join(root, alias[1]) : path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
    if (read(c) !== undefined) {
      return c;
    }
  }
  return undefined;
}

/** Walks the runtime import graph from `entries`. `read` returns file text or undefined (so tests can plant files). */
export function walkImports(root: string, entries: readonly string[], read: ReadSource): GraphResult {
  const seen = new Set<string>();
  const violations: string[] = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const text = read(file);
    if (text === undefined) {
      continue;
    }
    for (const spec of runtimeSpecifiers(text)) {
      const bare = !spec.startsWith('.') && !ALIASES.some(([a]) => a === spec);
      if (spec.startsWith('node:') || builtinModules.includes(spec.split('/')[0] as string)) {
        violations.push(`${file}: node built-in ${spec}`);
        continue;
      }
      if (bare) {
        violations.push(`${file}: unlisted package ${spec}`);
        continue;
      }
      if (FORBIDDEN_NAME.test(spec)) {
        violations.push(`${file}: forbidden specifier ${spec}`);
      }
      const target = resolveFile(root, file, spec, read);
      if (target === undefined) {
        violations.push(`${file}: cannot resolve ${spec}`);
        continue;
      }
      const norm = target.replace(/\\/gu, '/');
      if (FORBIDDEN_PATH.some((re) => re.test(norm)) || FORBIDDEN_NAME.test(path.basename(norm))) {
        violations.push(`${file}: reaches ${norm}`);
      }
      queue.push(target);
    }
  }
  return { visited: [...seen], violations };
}
