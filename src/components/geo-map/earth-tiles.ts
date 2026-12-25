/**
 * @file Earth tiles
 * @description Sharp ground for GeoMap: 512 px pictures of parts of the Earth, loaded only for the view on
 * screen. Address: `<base>/<layer>/<level>/<x>/<y>.jpg`. Level L has 2^(L+1) columns from longitude -180 going
 * east and 2^L rows from latitude +90 going south. The base address is PUBLIC_EARTH_TILES_URL at build time,
 * by default KeepTrack's public tiles; when it is empty or does not answer, the map keeps its built-in picture.
 *
 * Pictures: NASA Earth Observatory, Blue Marble Next Generation (day) and Black Marble (night), public domain.
 */

export const EARTH_TILE_PX = 512;
/** The NASA pictures are 86400 px wide, so level 6 (65536 px) is the last one that still adds detail */
export const EARTH_TILE_MAX_LEVEL = 6;

const MAX_LOADING = 8;
/** About two full screens; a decoded tile takes 1 MB */
const MAX_TILES_KEPT = 120;
/** Failures without one success: the server is not there, so stop asking */
const MAX_FIRST_FAILURES = 3;

export interface EarthTile {
  level: number;
  x: number;
  y: number;
}

/** What the map shows. Longitudes and latitudes of the edges, degrees */
export interface EarthView {
  west: number;
  east: number;
  north: number;
  south: number;
}

/** Degrees covered by one side of a tile */
export function earthTileSpan(level: number): number {
  return 180 / 2 ** level;
}

/** The first level that has at least one picture pixel for each screen pixel, or the finest there is */
export function earthTileLevel(degPerScreenPx: number): number {
  const level = Math.ceil(Math.log2(180 / (EARTH_TILE_PX * degPerScreenPx)) - 1e-9);
  return Math.min(EARTH_TILE_MAX_LEVEL, Math.max(0, level));
}

/** Tiles that touch the view, nearest to its middle first */
export function earthTilesInView(view: EarthView, level: number): EarthTile[] {
  const span = earthTileSpan(level);
  const clamp = (value: number, count: number): number => Math.min(count - 1, Math.max(0, value));
  const columns = 2 ** (level + 1);
  const rows = 2 ** level;
  const x0 = clamp(Math.floor((view.west + 180) / span), columns);
  const x1 = clamp(Math.ceil((view.east + 180) / span) - 1, columns);
  const y0 = clamp(Math.floor((90 - view.north) / span), rows);
  const y1 = clamp(Math.ceil((90 - view.south) / span) - 1, rows);

  const tiles: EarthTile[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      tiles.push({ level, x, y });
    }
  }
  const midX = ((view.west + view.east) / 2 + 180) / span - 0.5;
  const midY = (90 - (view.north + view.south) / 2) / span - 0.5;
  return tiles.sort((a, b) => Math.hypot(a.x - midX, a.y - midY) - Math.hypot(b.x - midX, b.y - midY));
}

const keyOf = (tile: EarthTile): string => `${tile.level}/${tile.x}/${tile.y}`;

export class EarthTiles {
  /** Loaded pictures, the least recently drawn first */
  private readonly loaded_ = new Map<string, HTMLImageElement>();
  private readonly loading_ = new Map<string, HTMLImageElement>();
  private readonly failed_ = new Set<string>();
  private wanted_: EarthTile[] = [];
  private hasLoadedAny_ = false;
  private isDisposed_ = false;

  constructor(
    private readonly baseUrl_: string,
    private readonly layer_: 'day' | 'night',
    private readonly onLoad_: () => void
  ) {}

  /**
   * Draw what has loaded for this view and ask for the rest. A tile that is not here yet shows its part of a
   * coarser one, or leaves the background picture as it is.
   * @param pxPerUnit Screen pixels for each unit of the drawing context
   * @returns true when at least one tile was drawn
   */
  draw(ctx: CanvasRenderingContext2D, view: EarthView, width: number, pxPerUnit: number): boolean {
    if (!this.baseUrl_ || this.isServerMissing_()) {
      return false;
    }
    const unitsPerDeg = width / (view.east - view.west);
    const level = earthTileLevel(1 / (unitsPerDeg * pxPerUnit));
    const span = earthTileSpan(level);
    const tiles = earthTilesInView(view, level);
    // Edges on whole screen pixels, so that no thin line shows between two tiles
    const snap = (units: number): number => Math.round(units * pxPerUnit) / pxPerUnit;

    let hasDrawn = false;
    for (const tile of tiles) {
      const source = this.findLoaded_(tile);
      if (!source) {
        continue;
      }
      const left = snap((tile.x * span - 180 - view.west) * unitsPerDeg);
      const right = snap(((tile.x + 1) * span - 180 - view.west) * unitsPerDeg);
      const top = snap((view.north - (90 - tile.y * span)) * unitsPerDeg);
      const bottom = snap((view.north - (90 - (tile.y + 1) * span)) * unitsPerDeg);
      ctx.drawImage(source.image, source.sx, source.sy, source.size, source.size, left, top, right - left, bottom - top);
      hasDrawn = true;
    }

    this.wanted_ = tiles;
    this.loadNext_();
    return hasDrawn;
  }

  dispose(): void {
    this.isDisposed_ = true;
    this.wanted_ = [];
    for (const image of this.loading_.values()) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    this.loading_.clear();
    this.loaded_.clear();
  }

  private isServerMissing_(): boolean {
    return !this.hasLoadedAny_ && this.failed_.size >= MAX_FIRST_FAILURES;
  }

  /** The tile itself, or the part of the nearest coarser tile that covers the same ground */
  private findLoaded_(tile: EarthTile): { image: HTMLImageElement; sx: number; sy: number; size: number } | null {
    for (let up = 0; up <= tile.level; up++) {
      const scale = 2 ** up;
      const key = keyOf({ level: tile.level - up, x: Math.floor(tile.x / scale), y: Math.floor(tile.y / scale) });
      const image = this.loaded_.get(key);
      if (image) {
        this.loaded_.delete(key);
        this.loaded_.set(key, image);
        const size = EARTH_TILE_PX / scale;
        return { image, sx: (tile.x % scale) * size, sy: (tile.y % scale) * size, size };
      }
    }
    return null;
  }

  /** Only tiles of the latest view are asked for, so a fast zoom does not queue every level on the way */
  private loadNext_(): void {
    for (const tile of this.wanted_) {
      if (this.loading_.size >= MAX_LOADING || this.isServerMissing_()) {
        return;
      }
      const key = keyOf(tile);
      if (this.loaded_.has(key) || this.loading_.has(key) || this.failed_.has(key)) {
        continue;
      }
      const image = new Image();
      this.loading_.set(key, image);
      image.onload = () => this.settle_(key, image);
      image.onerror = () => this.settle_(key, null);
      image.src = `${this.baseUrl_.replace(/\/+$/u, '')}/${this.layer_}/${key}.jpg`;
    }
  }

  private settle_(key: string, image: HTMLImageElement | null): void {
    this.loading_.delete(key);
    if (this.isDisposed_) {
      return;
    }
    if (image) {
      this.hasLoadedAny_ = true;
      this.loaded_.set(key, image);
      for (const oldest of this.loaded_.keys()) {
        if (this.loaded_.size <= MAX_TILES_KEPT) {
          break;
        }
        this.loaded_.delete(oldest);
      }
      this.onLoad_();
    } else {
      this.failed_.add(key);
    }
    this.loadNext_();
  }
}
