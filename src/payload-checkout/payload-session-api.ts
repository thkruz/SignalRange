/**
 * @file Payload session, as the game sees it
 * @description `session/payload-session.ts` runs the spacecraft (lib/klsat) and
 * its ground system (lib/klgs) and is type checked on its own, with the strict
 * settings those libraries need (tsconfig.spacecraft.json). The game reads only
 * this file, and loads the session with loadPayloadSession().
 */

/** Mission control site that tracks the spacecraft. Same fields as a klgs `Station`. */
export interface PayloadStation {
  name: string;
  latDeg: number;
  lonDeg: number;
  /** Metres above the ellipsoid. */
  altM: number;
  /** Lowest elevation the dish works at. */
  maskDeg: number;
}

export interface PayloadSessionOptions {
  /** Mission time zero, UTC ms. Whole seconds. */
  startUtcMs: number;
  /** Hours of passes to plan, from mission time zero. */
  hours: number;
  station: PayloadStation;
  /** What the camera sees with its cover open: a JPEG. Left out: the test target that comes with the spacecraft. */
  scene?: Uint8Array;
  /** An earlier shift left the spacecraft awake, with its camera cover closed. Otherwise it starts in SAFE with the cover open. */
  isAwake?: boolean;
  /** Takes the picture instead of `scene`, from where the camera is and where it looks. Not asked while the cover is closed. */
  camera?: (view: PayloadCameraView) => Uint8Array;
  seed: number;
  saved?: SavedPayloadSession;
}

/** The camera at the moment of a capture. Earth-fixed axes: x to latitude 0, longitude 0 and z to the north pole. */
export interface PayloadCameraView {
  utcMs: number;
  positionKm: readonly [number, number, number];
  /** Unit vectors: the way the camera looks, and the top of its picture. */
  look: readonly [number, number, number];
  up: readonly [number, number, number];
  /** Across the width of the picture. */
  fovDeg: number;
  widthPx: number;
  heightPx: number;
}

/** Safe to write as JSON. Only the session module reads what is inside `state`. */
export interface SavedPayloadSession {
  version: 1;
  elapsedMs: number;
  state: unknown;
}

export interface PayloadCommand {
  name: string;
  [argument: string]: number | string | boolean;
}

/** sent and accepted are on the way; every other stage is an end. */
export interface PayloadCommandRecord {
  commandId: number;
  name: string;
  stage: string;
  reason: string | null;
  /** What the spacecraft sent back with its answer, such as `image 2`. */
  answer: string | null;
  issuedAtMs: number;
  updatedAtMs: number;
}

export interface PayloadImage {
  imageId: number;
  status: 'receiving' | 'ok' | 'bad' | 'incomplete';
  chunksHave: number;
  chunksTotal: number;
  crc32Hex: string;
  capturedUtcMs: number | null;
}

/** One picture on the spacecraft, from its last list. */
export interface PayloadListedImage {
  imageId: number;
  lengthBytes: number;
  capturedUtcMs: number | null;
}

/** What the flight controller can know now. Null: no telemetry says it. */
export interface PayloadView {
  utcMs: number;
  mode: string | null;
  /** The ground's receiver: none, weak or locked. */
  radio: string | null;
  elevationDeg: number | null;
  azimuthDeg: number | null;
  /** True while telemetry says the spacecraft hears the station and that telemetry is fresh. */
  isInContact: boolean;
  isStale: boolean;
  cover: 'OPEN' | 'CLOSED' | 'UNKNOWN' | null;
  /** The last pointing telemetry, with the time it arrived. A completed command changes `target` at once; `angleDeg` follows as the spacecraft turns. */
  pointing: { target: 'OFF' | 'SUN' | 'NADIR' | 'UNKNOWN'; angleDeg: number | null; atMs: number } | null;
  /** Seconds to the next rise over the station, or to the next set while it is up. */
  nextPass: { kind: 'rise' | 'set'; inS: number } | null;
  /** Why no command can go now. */
  refuseReason: string | null;
  commands: PayloadCommandRecord[];
  images: PayloadImage[];
  listed: PayloadListedImage[];
}

export interface PayloadSession {
  /** Mission time, ms. */
  readonly elapsedMs: number;
  /** Runs whole steps up to a mission time. False when `budgetMs` of computer time ran out first; call again to go on. */
  advanceTo(elapsedMs: number, budgetMs?: number): boolean;
  /** Runs until `done`, or until the limit. True when `done`. */
  runUntil(done: () => boolean, limitMs: number): boolean;
  /** False when the ground system did not take the command. */
  send(command: PayloadCommand): boolean;
  /** Sends a command and runs to its end. True when the spacecraft completed it. */
  sendAndWait(command: PayloadCommand): boolean;
  view(): PayloadView;
  /** The JPEG of a picture whose checksum the ground has verified, or null. */
  picture(imageId: number): Uint8Array | null;
  /** The session goes on after this. */
  save(): SavedPayloadSession;
}

export type OpenPayloadSession = (options: PayloadSessionOptions) => Promise<PayloadSession>;

export async function loadPayloadSession(): Promise<OpenPayloadSession> {
  const { openPayloadSession } = await import(/* webpackChunkName: "payload-session" */ '@payload-session');
  return openPayloadSession;
}
