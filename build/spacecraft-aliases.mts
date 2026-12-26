/**
 * Where the spacecraft (lib/klsat) and its ground session (lib/klgs) are found.
 * rspack and vitest take these; tsconfig.spacecraft.json has the same list under `paths`
 * (test/build/spacecraft-aliases.test.ts compares them). Both libraries are used
 * from source, so their package.json exports do not apply.
 */
const KLGS = 'lib/klgs/packages';
const WITH_FILES = ['bundle-node', 'bundle-protocol', 'cop1', 'equipment', 'file-delivery', 'ground-network', 'ground-tls', 'link-coding', 'link-frames', 'link-security', 'mission', 'packet-capture', 'passes', 'payload', 'rf-environment', 'space-link', 'station', 'tracking-data'];

/** Order matters: the first match wins. `*` stands for one or more path parts. */
export const SPACECRAFT_ALIASES: readonly (readonly [specifier: string, target: string])[] = [
  // The one module of the game that uses them
  ['@payload-session', 'src/payload-checkout/session/payload-session.ts'],
  ['@klsat/core', 'lib/klsat/typescript/core/src/index.ts'],
  ['@klsat/craft', 'lib/klsat/typescript/craft/src/index.ts'],
  ['@klsat/assets/*', 'lib/klsat/assets/*'],
  // The page version of files, cryptography and paths, in tests too
  ['@klgs/host/*', `${KLGS}/host/src/*.browser.ts`],
  ['@klgs/server/*', `${KLGS}/server/src/*.ts`],
  ['@klgs/mission-klsat/protocol/*', 'lib/klgs/missions/klsat/protocol/*'],
  ['@klgs/mission-klsat/profiles/*', 'lib/klgs/missions/klsat/profiles/*'],
  ['@klgs/mission-klsat/*', 'lib/klgs/missions/klsat/src/*.ts'],
  ...WITH_FILES.flatMap((name) => [
    [`@klgs/${name}`, `${KLGS}/${name}/src/index.ts`] as const,
    [`@klgs/${name}/*`, `${KLGS}/${name}/src/*.ts`] as const,
  ]),
];
