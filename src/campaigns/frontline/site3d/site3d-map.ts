/**
 * @file site3d-map - What each plant target is in the 3D site, and where the player stands to look at it
 * @description Object, box, point and cable names come from the Blender build (src/private/art/scenes/c6-camp).
 * Positions and directions are in its axes: x right of the door, y into the tent (or away from the player), z up, meters.
 */

import type { CloseupId } from '@app/physical/ui/site-types';
import type { Vec3 } from './projection';

export type SiteMode3d = 'camp' | 'post';
export type SceneView = 'inside' | 'outside' | 'forward';

/** One thing the overlay can point at */
export type Anchor = { parts: string[] } | { box: string } | { point: string } | { cable: string } | { corners: Vec3[] };

/** The tent door, as a sheet just outside the canvas */
const DOOR: Vec3[] = [-0.85, 0.85].flatMap((x) => [0.12, 1.92].map((z): Vec3 => [x, -0.02, z]));

export const TARGETS: Record<string, Anchor> = {
  'skylink-dish': { parts: ['skylink-dish'] },
  'vsat-dish': { parts: ['vsat-dish'] },
  'vsat-mount': { parts: ['vsat-mount'] },
  'vsat-lnb': { parts: ['vsat-lnb'] },
  'vsat-feed': { point: 'vsat-feed' },
  'skylink-router': { parts: ['skylink-router'] },
  'vsat-modem': { parts: ['vsat-modem'] },
  laptop: { parts: ['laptop'] },
  'power-station': { parts: ['power-station'] },
  'power-strip': { parts: ['power-strip'] },
  generator: { parts: ['generator'] },
  'cable-entry': { parts: ['cable-entry', 'cable-entry-inside'] },
  door: { corners: DOOR },
  'router:dc': { box: 'router:dc' },
  'modem:dc': { box: 'modem:dc' },
  'ps:ac-out': { box: 'ps:ac-out' },
  'ps:dc-out': { box: 'ps:dc-out' },
  'ps:in': { box: 'ps:in' },
  'strip:router': { box: 'strip:router' },
  'strip:modem': { box: 'strip:modem' },
  'strip:in': { box: 'strip:in' },
  'generator:out': { box: 'generator:out' },
  'generator:fuel': { box: 'generator:fuel' },
  'skylink-cable:router': { point: 'skylink-cable:router' },
  'skylink-cable:dish': { point: 'skylink-cable:dish' },
  'vsat-ifl:modem': { point: 'vsat-ifl:modem' },
  'vsat-ifl:lnb': { point: 'vsat-ifl:lnb' },
  'led:skylink-router': { point: 'led:router' },
  'led:vsat-modem': { point: 'led:modem' },
  'skylink-cable': { cable: 'skylink-cable' },
  'vsat-ifl': { cable: 'vsat-ifl' },
};

/** Hotspots and regions whose 3D thing differs from their plant target */
const OVERRIDES: Record<string, string> = {
  'site-in-cable-entry': 'cable-entry',
  'site-out-cable-entry': 'cable-entry',
  'site-in-door': 'door',
  'site-out-door': 'door',
  'cu-vsat-mount': 'vsat-mount',
  'cu-gen-fuel': 'generator:fuel',
};

/** TARGETS key for a hotspot, region, probe or cable of the overlay */
export const targetKey = (id: string, plantId: string | undefined): string | null => {
  const key = OVERRIDES[id] ?? plantId;

  return key && key in TARGETS ? key : null;
};

/** Scene objects lit up while the player points at a target */
export const partsOf = (key: string | null): string[] => {
  const anchor = key ? TARGETS[key] : undefined;
  if (!anchor) {
    return [];
  }
  if ('parts' in anchor) {
    return key === 'vsat-dish' ? ['vsat-dish', 'vsat-mount'] : anchor.parts;
  }

  return 'cable' in anchor ? [anchor.cable, `${anchor.cable}-inside`] : [];
};

/** Plant ids an object needs on the site; anything not listed is always there */
export const NEEDS: Record<string, string> = {
  'vsat-dish': 'vsat-dish',
  'vsat-feed': 'vsat-dish',
  'vsat-mount': 'vsat-dish',
  'vsat-lnb': 'vsat-lnb',
  'vsat-cases': 'vsat-dish',
  sandbags: 'vsat-dish',
  'vsat-ifl': 'vsat-ifl',
  'vsat-ifl-inside': 'vsat-ifl',
  'vsat-modem': 'vsat-modem',
  'modem-wiring': 'vsat-modem',
};

/** A place to stand */
export interface Stand {
  from: Vec3;
  to: Vec3;
  fov: number;
}

/** A look at one thing: `dir` points from it to the eye, `size` is how much of the scene is in the picture (meters, top to bottom) */
export interface Look {
  at: string;
  dir: Vec3;
  size: number;
  /** Moves the middle of the picture off the thing's own middle */
  shift?: Vec3;
}

export const STANDS: Record<SceneView, Stand> = {
  outside: { from: [-2.5, -9.5, 1.85], to: [-3.0, -1.0, 0.8], fov: 50 },
  inside: { from: [0.35, 4.1, 1.6], to: [-1.6, 2.1, 0.78], fov: 56 },
  forward: { from: [0.2, -5.6, 1.76], to: [0.62, 1.0, 0.72], fov: 48 },
};

type Looks = Record<CloseupId, { look: Look; focus?: Record<string, Look> }>;

const CAMP_LOOKS: Looks = {
  router: {
    look: { at: 'skylink-router', dir: [0.72, 0.2, 0.62], size: 0.42 },
    focus: {
      'skylink-cable:router': { at: 'skylink-cable:router', dir: [-0.3, 0.75, 0.75], size: 0.22 },
      'router:dc': { at: 'router:dc', dir: [-0.3, -0.75, 0.75], size: 0.22 },
    },
  },
  modem: {
    look: { at: 'vsat-modem', dir: [0.8, 0.12, 0.6], size: 0.36 },
    focus: {
      'modem:dc': { at: 'modem:dc', dir: [-0.5, -0.45, 0.8], size: 0.2 },
      'vsat-ifl:modem': { at: 'vsat-ifl:modem', dir: [0.62, 0.5, 0.6], size: 0.17 },
    },
  },
  laptop: { look: { at: 'laptop', dir: [0.88, -0.16, 0.42], size: 0.46 } },
  'power-station': {
    look: { at: 'power-station', dir: [0.86, 0.2, 0.42], size: 0.56 },
    focus: { 'ps:in': { at: 'ps:in', dir: [0.45, -0.85, 0.3], size: 0.3 } },
  },
  'power-strip': { look: { at: 'power-strip', dir: [0.7, 0.1, 0.72], size: 0.5 } },
  'flap-in': { look: { at: 'cable-entry', dir: [0.3, 0.88, 0.38], size: 0.85 } },
  'skylink-dish': {
    look: { at: 'skylink-dish', dir: [0.35, -0.9, 0.34], size: 0.95 },
    focus: { 'skylink-cable:dish': { at: 'skylink-cable:dish', dir: [0.72, -0.66, -0.3], size: 0.2 } },
  },
  'vsat-dish': { look: { at: 'vsat-dish', dir: [0.5, -0.82, 0.2], size: 1.9, shift: [0, 0, -0.18] } },
  lnb: {
    look: { at: 'vsat-lnb', dir: [0.86, 0.5, 0.3], size: 0.95 },
    focus: {
      'vsat-feed': { at: 'vsat-feed', dir: [0.8, -0.5, 0.25], size: 0.36 },
      'vsat-ifl:lnb': { at: 'vsat-ifl:lnb', dir: [-0.35, 0.9, 0.35], size: 0.18 },
    },
  },
  generator: {
    look: { at: 'generator', dir: [0.72, -0.5, 0.5], size: 0.72 },
    focus: {
      'generator:out': { at: 'generator:out', dir: [0.86, 0.38, 0.32], size: 0.34 },
      'generator:fuel': { at: 'generator:fuel', dir: [0.55, -0.5, 0.62], size: 0.36 },
    },
  },
  'flap-out': { look: { at: 'cable-entry', dir: [-0.2, -0.9, 0.38], size: 1.0 } },
  'skylink-cable': { look: { at: 'damage:skylink-cable', dir: [0.25, -0.6, 0.75], size: 0.34 } },
  'vsat-ifl': { look: { at: 'damage:vsat-ifl', dir: [0.3, -0.6, 0.75], size: 0.34 } },
};

const POST_LOOKS: Looks = {
  ...CAMP_LOOKS,
  router: {
    look: { at: 'router-case', dir: [-0.1, -0.72, 0.68], size: 0.62, shift: [0, 0, -0.08] },
    focus: {
      'skylink-router': { at: 'skylink-router', dir: [-0.1, -0.7, 0.7], size: 0.34 },
      'skylink-cable:router': { at: 'skylink-cable:router', dir: [-0.05, -0.6, 0.8], size: 0.2 },
      'router:dc': { at: 'router:dc', dir: [0.05, -0.6, 0.8], size: 0.2 },
      'vsat-modem': { at: 'vsat-modem', dir: [0.05, -0.7, 0.7], size: 0.34 },
      'modem:dc': { at: 'modem:dc', dir: [0.1, 0.45, 0.88], size: 0.2 },
      'vsat-ifl:modem': { at: 'vsat-ifl:modem', dir: [0.3, -0.6, 0.75], size: 0.18 },
    },
  },
  laptop: { look: { at: 'laptop', dir: [-0.1, -0.88, 0.42], size: 0.46 } },
  'power-station': {
    look: { at: 'power-station', dir: [0.1, -0.86, 0.42], size: 0.56 },
    focus: { 'ps:in': { at: 'ps:in', dir: [-0.5, -0.87, 0.32], size: 0.3 } },
  },
  'power-strip': { look: { at: 'power-strip', dir: [-0.06, -0.9, 0.3], size: 0.52 } },
  'skylink-dish': {
    look: { at: 'skylink-dish', dir: [-0.62, -0.72, 0.34], size: 0.95 },
    focus: { 'skylink-cable:dish': { at: 'skylink-cable:dish', dir: [-0.74, -0.6, -0.3], size: 0.2 } },
  },
  'vsat-dish': { look: { at: 'vsat-dish', dir: [-0.42, -0.86, 0.2], size: 1.9, shift: [0, 0, -0.18] } },
  lnb: {
    look: { at: 'vsat-lnb', dir: [-0.3, -0.88, 0.3], size: 1.3 },
    focus: {
      'vsat-feed': { at: 'vsat-feed', dir: [-0.55, -0.75, 0.25], size: 0.36 },
      'vsat-ifl:lnb': { at: 'vsat-ifl:lnb', dir: [0.3, -0.88, 0.4], size: 0.18 },
    },
  },
  generator: {
    look: { at: 'generator', dir: [0.7, -0.62, 0.42], size: 0.78 },
    focus: {
      'generator:out': { at: 'generator:out', dir: [0.88, -0.42, 0.32], size: 0.34 },
      'generator:fuel': { at: 'generator:fuel', dir: [0.45, -0.6, 0.62], size: 0.36 },
    },
  },
};

export const looksFor = (mode: SiteMode3d): Looks => (mode === 'post' ? POST_LOOKS : CAMP_LOOKS);

/** The look of a close-up while a target is selected (the close-up's own look when the target has none) */
export const lookAt = (mode: SiteMode3d, id: CloseupId, key: string | null): Look => {
  const entry = looksFor(mode)[id];

  return (key && entry.focus?.[key]) || entry.look;
};
