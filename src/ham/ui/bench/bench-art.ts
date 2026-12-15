/**
 * @file bench-art - Painted equipment art for the C3 bench and close-up faceplates
 * @description Each entry names a cut-out webp under public/assets/campaigns/home-sdr/bench/ and
 * the regions of that picture that the UI draws over or makes clickable. Boxes are fractions of
 * the image (x, y, w, h in 0..1), so overlays scale with the image. The art has blank screens
 * and unlabelled keys; text, readouts, needles and hit areas are SVG/HTML drawn on top.
 */

import { getAssetUrl } from '@app/utils/asset-url';
import type { ConnectorFamily, ConnectorGender, PortDef } from '../../ham-types';

export interface ArtBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A connector painted in the picture: the point a cable meets (fractions of the picture), what it is, and which way the cable leaves */
export interface ArtConnector {
  x: number;
  y: number;
  family: ConnectorFamily;
  gender: ConnectorGender;
  side: 'left' | 'right' | 'top' | 'bottom';
}

export interface EquipmentArt {
  /** URL of the cut-out picture */
  src: string;
  /** Pixel size of the picture, for the aspect ratio */
  width: number;
  height: number;
  /** The picture is drawn mirrored left-right (the file has the connectors the wrong way round for the bench layout); regions are in the mirrored, displayed picture */
  mirror?: boolean;
  /** Named regions: screen, knobs, keys, jacks, connectors */
  regions: Record<string, ArtBox>;
  /** Drawn size on the bench (w, h scene units), kept to the picture's aspect; without it the kind's default size is used */
  size?: readonly [number, number];
  /** Painted connectors the device's ports attach to, matched to ports by family and gender (see matchConnectors) */
  connectors?: Record<string, ArtConnector>;
  /** A nearer picture for the close-up panel, with its own regions */
  closeup?: EquipmentArt;
}

/** Site-relative folder of the art; the pictures are served from the assets host (R2) in production, so URLs go through getAssetUrl */
export const ART_PATH = '/assets/campaigns/home-sdr/bench/';
const ART_ROOT = getAssetUrl(ART_PATH);

const box = (x: number, y: number, w: number, h: number): ArtBox => ({ x, y, w, h });

/** Keyed by the art name; see ART_FOR_KIND for which device kinds use which picture */
export const EQUIPMENT_ART: Record<string, EquipmentArt> = {
  ht: {
    src: `${ART_ROOT}ht.webp`,
    width: 322,
    height: 720,
    regions: {
      screen: box(0.23, 0.3, 0.55, 0.183),
      keypad: box(0.18, 0.54, 0.64, 0.31),
      speaker: box(0.2, 0.86, 0.6, 0.11),
      antenna: box(0.18, 0, 0.17, 0.13),
      volumeKnob: box(0.58, 0.04, 0.16, 0.09),
      // The PTT is on the left side, out of view: drawn as a tab on the left edge
      ptt: box(0, 0.34, 0.09, 0.2),
    },
  },
  mobile: {
    src: `${ART_ROOT}mobile.webp`,
    width: 720,
    height: 274,
    regions: {
      screen: box(0.246, 0.431, 0.461, 0.252),
      mainKnob: box(0.74, 0.3, 0.18, 0.55),
      volumeKnob: box(0.05, 0.35, 0.09, 0.27),
      micJack: box(0.14, 0.68, 0.08, 0.24),
      keys: box(0.25, 0.74, 0.46, 0.13),
    },
  },
  hf: {
    src: `${ART_ROOT}hf.webp`,
    width: 720,
    height: 314,
    regions: {
      screen: box(0.128, 0.341, 0.594, 0.226),
      mainKnob: box(0.76, 0.48, 0.17, 0.46),
      smallKnobs: box(0.06, 0.72, 0.13, 0.17),
      keys: box(0.24, 0.74, 0.44, 0.14),
      topKeys: box(0.74, 0.3, 0.12, 0.16),
      jacks: box(0.58, 0.74, 0.1, 0.14),
    },
  },
  multimeter: {
    src: `${ART_ROOT}multimeter.webp`,
    width: 419,
    height: 720,
    regions: {
      screen: box(0.165, 0.111, 0.549, 0.199),
      dial: box(0.28, 0.37, 0.44, 0.24),
      jackCom: box(0.26, 0.72, 0.13, 0.08),
      jackV: box(0.46, 0.72, 0.13, 0.08),
      jackA: box(0.66, 0.7, 0.13, 0.1),
    },
  },
  swr: {
    src: `${ART_ROOT}swr.webp`,
    width: 720,
    height: 520,
    regions: {
      // Cream face; the painted needle is covered by a redrawn face with a live needle
      face: box(0.126, 0.169, 0.664, 0.454),
      pivot: box(0.43, 0.58, 0, 0),
      knob: box(0.41, 0.77, 0.11, 0.14),
      connectorTx: box(0.88, 0.36, 0.09, 0.12),
      connectorAnt: box(0.88, 0.5, 0.09, 0.12),
    },
  },
  analyzer: {
    src: `${ART_ROOT}analyzer.webp`,
    width: 396,
    height: 720,
    regions: {
      screen: box(0.217, 0.247, 0.583, 0.285),
      dpad: box(0.3, 0.6, 0.4, 0.22),
      keys: box(0.12, 0.87, 0.76, 0.08),
      connector: box(0.38, 0, 0.24, 0.1),
    },
  },
  psu: {
    src: `${ART_ROOT}psu.webp`,
    width: 720,
    height: 605,
    regions: {
      voltMeter: box(0.151, 0.413, 0.271, 0.169),
      ampMeter: box(0.569, 0.413, 0.274, 0.165),
      powerSwitch: box(0.19, 0.75, 0.08, 0.12),
      dcOutlets: box(0.38, 0.76, 0.26, 0.11),
      postNeg: box(0.67, 0.76, 0.09, 0.13),
      postPos: box(0.76, 0.75, 0.1, 0.16),
    },
  },
  sdr: {
    // Photo-look USB SDR: SMA jack on the left (toward the adapter and coax), USB plug on the right (toward the laptop)
    src: `${ART_ROOT}sdr-photo.webp`,
    width: 900,
    height: 256,
    size: [140, 40],
    regions: {
      sma: box(0, 0.3, 0.08, 0.4),
      led: box(0.191, 0.614, 0.026, 0.09),
      usb: box(0.91, 0.25, 0.09, 0.5),
    },
    connectors: {
      sma: { x: 0.0041, y: 0.5015, family: 'SMA', gender: 'jack', side: 'left' },
      usb: { x: 0.9944, y: 0.5015, family: 'USB-A', gender: 'plug', side: 'right' },
    },
    closeup: {
      src: `${ART_ROOT}sdr-photo-face.webp`,
      width: 900,
      height: 466,
      regions: {
        sma: box(0, 0.66, 0.14, 0.34),
        led: box(0.285, 0.54, 0.031, 0.06),
        usb: box(0.88, 0, 0.12, 0.25),
      },
    },
  },
  groundPlane: {
    // Quarter-wave ground-plane vertical: whip, four drooping radials, SO-239 jack under the hub
    src: `${ART_ROOT}antenna-vertical.webp`,
    width: 569,
    height: 900,
    size: [95, 150],
    regions: {
      feed: box(0.44, 0.49, 0.17, 0.09),
    },
    connectors: {
      so239: { x: 0.5237, y: 0.5397, family: 'UHF', gender: 'jack', side: 'right' },
    },
    closeup: {
      src: `${ART_ROOT}antenna-vertical-face.webp`,
      width: 900,
      height: 900,
      regions: {
        feed: box(0.4, 0.6, 0.2, 0.15),
      },
    },
  },
  adapterSmaUhf: {
    // SMA plug (gold coupling nut) on the right, UHF SO-239 jack body on the left; mirrored on the bench when the SMA end faces left
    src: `${ART_ROOT}adapter-sma-uhf.webp`,
    width: 640,
    height: 379,
    size: [56, 33],
    regions: {
      uhf: box(0, 0, 0.42, 1),
      sma: box(0.7, 0.2, 0.3, 0.6),
    },
    connectors: {
      uhf: { x: 0.0229, y: 0.4884, family: 'UHF', gender: 'jack', side: 'left' },
      sma: { x: 0.9857, y: 0.4884, family: 'SMA', gender: 'plug', side: 'right' },
    },
    closeup: {
      src: `${ART_ROOT}adapter-sma-uhf-face.webp`,
      width: 900,
      height: 701,
      regions: {
        uhf: box(0.04, 0.42, 0.32, 0.48),
        sma: box(0.78, 0.12, 0.2, 0.3),
      },
    },
  },
};

/**
 * Front-on faceplates for the held instruments (Phase 47, issue 307): the painted controls are wells the live
 * DOM controls sit on (see painted-face.ts). Same cut-out format as EQUIPMENT_ART, but a flat view, with the
 * screen, windows, knobs and keys left blank for the UI to draw on. Boxes are fractions of the picture.
 */
export const FACE_ART: Record<string, EquipmentArt> = {
  analyzer: {
    src: `${ART_ROOT}analyzer-face.webp`,
    width: 745,
    height: 1094,
    regions: {
      screen: box(0.148, 0.151, 0.708, 0.428),
      entry1: box(0.152, 0.617, 0.2, 0.086),
      entry2: box(0.4, 0.617, 0.2, 0.086),
      entry3: box(0.647, 0.617, 0.2, 0.086),
      keyLeft: box(0.144, 0.754, 0.173, 0.115),
      keyRight: box(0.687, 0.754, 0.173, 0.115),
      knob: box(0.357, 0.738, 0.288, 0.196),
    },
  },
  swr: {
    src: `${ART_ROOT}swr-face.webp`,
    width: 1100,
    height: 768,
    regions: {
      face: box(0.1, 0.105, 0.77, 0.54),
      window1: box(0.082, 0.734, 0.2, 0.137),
      window2: box(0.319, 0.734, 0.2, 0.137),
      window3: box(0.563, 0.734, 0.203, 0.137),
      key: box(0.808, 0.723, 0.1, 0.144),
    },
  },
  multimeter: {
    src: `${ART_ROOT}multimeter-face.webp`,
    width: 635,
    height: 1100,
    regions: {
      screen: box(0.181, 0.083, 0.638, 0.129),
      dial: box(0.25, 0.318, 0.5, 0.287),
      // The five printed dots round the dial: the function positions
      modeOff: box(0.124, 0.534, 0.14, 0.044),
      modeDcv: box(0.136, 0.305, 0.14, 0.044),
      modeDca: box(0.426, 0.246, 0.14, 0.044),
      modeOhm: box(0.707, 0.305, 0.14, 0.044),
      modeCont: box(0.734, 0.534, 0.14, 0.044),
      knobRed: box(0.164, 0.649, 0.124, 0.072),
      knobBlack: box(0.33, 0.649, 0.124, 0.072),
      knobSeries: box(0.496, 0.649, 0.124, 0.072),
      key: box(0.697, 0.63, 0.16, 0.092),
    },
  },
};

/** Device kinds (HamDeviceKind) drawn with painted art */
export const ART_FOR_KIND: Record<string, keyof typeof EQUIPMENT_ART> = {
  handheld: 'ht',
  'dmr-handheld': 'ht',
  mobile: 'mobile',
  'hf-rig': 'hf',
  multimeter: 'multimeter',
  'swr-meter': 'swr',
  analyzer: 'analyzer',
  'power-supply': 'psu',
  sdr: 'sdr',
};

export function artForKind(kind: string): EquipmentArt | null {
  const key = ART_FOR_KIND[kind];

  return key ? EQUIPMENT_ART[key] : null;
}

/** What the art choice needs to know about a device */
export interface ArtDevice {
  kind: string;
  antenna?: { kind: string };
}

/**
 * Pictures that fit only some devices of a kind: the ground-plane picture is a quarter-wave vertical, the adapter
 * picture an SMA-plug to UHF-jack adapter. Other antennas and adapters keep their drawn shapes.
 */
const ART_FOR_DEVICE: readonly { kind: string; art: keyof typeof EQUIPMENT_ART; when: (d: ArtDevice) => boolean }[] = [
  { kind: 'antenna', art: 'groundPlane', when: (d) => d.antenna?.kind === 'quarter-wave-vertical' },
  { kind: 'adapter', art: 'adapterSmaUhf', when: () => true },
];

/**
 * Which port goes to which painted connector: each port takes an unused connector of the same family and gender.
 * Null when the picture has no connectors or a port has no match (the picture is then the wrong part).
 */
export function matchConnectors(art: EquipmentArt, ports: readonly PortDef[]): Map<string, ArtConnector> | null {
  const conns = Object.values(art.connectors ?? {});
  if (conns.length === 0) return null;
  const used = new Set<ArtConnector>();
  const out = new Map<string, ArtConnector>();
  for (const p of ports) {
    const c = conns.find((k) => !used.has(k) && k.family === p.family && k.gender === p.gender);
    if (!c) return null;
    used.add(c);
    out.set(p.id, c);
  }

  return out;
}

/** The art key for one device, or null for a drawn shape. Device-specific pictures must match every port */
export function artKeyFor(d: ArtDevice, ports: readonly PortDef[]): string | null {
  const special = ART_FOR_DEVICE.find((r) => r.kind === d.kind && r.when(d) && matchConnectors(EQUIPMENT_ART[r.art], ports));
  if (special) return special.art;
  if (ART_FOR_DEVICE.some((r) => r.kind === d.kind)) return null;

  return ART_FOR_KIND[d.kind] ?? null;
}

/** The picture fitted (aspect kept, centred) into a box: where it is drawn, in the box's units */
export function artRect(b: { x: number; y: number; w: number; h: number }, art: EquipmentArt): ArtBox {
  const scale = Math.min(b.w / art.width, b.h / art.height);
  const w = art.width * scale;
  const h = art.height * scale;

  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
