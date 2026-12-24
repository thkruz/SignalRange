/**
 * @file hanging-shapes - What shows once a plug is out: its contacts, and the face of the empty socket
 * @description The site models have the plugs pushed in, so their front ends were never modeled. Measured from the face of the
 * socket, meters: z points into the socket, x along the cord of an angled plug.
 */

import * as THREE from 'three';

export interface Shape {
  /** Name of a material of the site models */
  material: string;
  geometry: THREE.BufferGeometry;
}

const rod = (material: string, r: number, z0: number, z1: number, x = 0, y = 0): Shape => ({
  material,
  geometry: new THREE.CylinderGeometry(r, r, z1 - z0, 20).rotateX(Math.PI / 2).translate(x, y, (z0 + z1) / 2),
});
const block = (material: string, w: number, h: number, z0: number, z1: number, x = 0, y = 0): Shape => ({
  material,
  geometry: new THREE.BoxGeometry(w, h, z1 - z0).translate(x, y, (z0 + z1) / 2),
});

/** Two round pins of a mains plug */
const pins = (): Shape[] => [-0.0095, 0.0095].map((y) => rod('Chrome', 0.0024, -0.002, 0.017, 0, y));
const barrel = (): Shape[] => [rod('SoftBlack', 0.0042, -0.001, 0.0015), rod('Chrome', 0.0028, 0, 0.0105), rod('Void', 0.0013, 0.0105, 0.0107)];
/** The shell of the SkyLink plug, with its row of contacts */
const data = (): Shape[] => [block('CastGrey', 0.0075, 0.0115, -0.001, 0.0105), block('Void', 0.0045, 0.0088, 0.0105, 0.0107), block('Brass', 0.0012, 0.0076, 0.0106, 0.0109)];

/** The front end of each plug */
export const TIPS: Readonly<Record<string, () => Shape[]>> = {
  'skylink-cable:dish': data,
  'skylink-cable:router': data,
  'vsat-ifl:lnb': () => [rod('Chrome', 0.0082, -0.002, 0.012), rod('Void', 0.0062, 0.012, 0.0122), rod('Brass', 0.0008, 0.012, 0.0145)],
  'vsat-ifl:modem': () => [rod('Void', 0.0044, -0.0004, 0.0002), rod('Brass', 0.0006, -0.0004, 0.0028)],
  'generator:out': pins,
  'ps:in': () => [rod('SoftBlack', 0.0098, -0.001, 0.011), rod('Void', 0.0078, 0.011, 0.0112), ...[-0.0035, 0.0035].map((y) => rod('Brass', 0.0014, 0.011, 0.0114, 0, y))],
  'ps:ac-out': pins,
  'ps:dc-out': () => [rod('Chrome', 0.0042, -0.001, 0.01), rod('Void', 0.003, 0.01, 0.0102)],
  'strip:in': () => [0, 1, 2].map((k) => rod('Void', 0.0036, 0.014, 0.0143, 0.011 * Math.cos(k * 2.094), 0.011 * Math.sin(k * 2.094))),
  'strip:router': pins,
  'strip:modem': pins,
  'router:dc': barrel,
  'modem:dc': barrel,
};

/** What the models leave out of the empty sockets */
export const SOCKETS: Readonly<Record<string, () => Shape[]>> = {
  'vsat-ifl:lnb': () => [rod('Chrome', 0.0076, -0.006, 0.014), rod('Void', 0.0056, -0.0063, -0.006), rod('Brass', 0.0011, -0.0066, -0.0062)],
  'vsat-ifl:modem': () => [rod('Void', 0.0016, -0.0003, 0)],
  'ps:in': () => [rod('CastGrey', 0.0135, -0.0008, 0), rod('Void', 0.0112, -0.0011, -0.0008), ...[-0.0035, 0.0035].map((y) => rod('Brass', 0.0013, -0.003, -0.001, 0, y))],
  'ps:dc-out': () => [rod('Void', 0.0046, -0.0006, 0)],
  'strip:in': () => [0, 1, 2].map((k) => rod('Chrome', 0.0024, 0.002, 0.018, 0.011 * Math.cos(k * 2.094), 0.011 * Math.sin(k * 2.094))),
  'modem:dc': () => [rod('Chrome', 0.0046, -0.0006, 0), rod('Void', 0.0035, -0.0008, -0.0006), rod('Brass', 0.0008, -0.0014, -0.0008)],
};
