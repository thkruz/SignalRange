/**
 * @file cable-work - Lays cables for a page that does not wait
 * @description Runs in the cable worker, and on the page itself when there is no worker. It keeps a router for every open
 * room and answers with what changed since its last answer about that room.
 */
import { roundEdges } from '@app/cctv/indoor/round-edges';
import type { Buffers } from '@app/site3d/cables/shapes';
import { type Built, type Drawing, HungCables } from './hung-cables';
import { layPlaced, type PlacedInput, placedInput } from './placed-input';
import { type CableInput, type CablePlan, CableRouter, type RoutedRun } from './route-cables';
import { type StationInput, stationInput } from './station-input';
import { inSlices, pause } from './steps';

export type LayInput = StationInput | PlacedInput;

/**
 * `settle` lays everything as a fresh load does and lets it hang. `drag` is for a part under the pointer. `route` lays
 * what changed, in the order of the changes, and makes no shapes; cables between placed connectors then lie as real ones do.
 */
export type LayKind = 'settle' | 'drag' | 'route';

export interface LayRequest {
  readonly id: number;
  readonly room: number;
  readonly kind: LayKind;
  readonly input: LayInput;
  /** The shapes get more pieces in their bends, for rooms with the full look */
  readonly isRounded?: boolean;
}

export type CableMessage = LayRequest | { readonly room: number; readonly isEnd: true };

/** A cable that changed, or the id of one that is as in the answer before */
export type Changed = RoutedRun | string;

export interface LayAnswer {
  readonly id: number;
  readonly plan: Omit<CablePlan, 'cables'> & { readonly cables: readonly Changed[] };
  readonly drawing?: Omit<Drawing, 'cables'> & { readonly cables: readonly Changed[] };
  /** Time the laying took, ms */
  readonly ms: number;
}

/** `isVoid`: a newer request came before the end. `error`: it could not be done. */
export type CableReply = LayAnswer | { readonly id: number; readonly isVoid: true } | { readonly id: number; readonly error: string };

interface Room {
  readonly router: CableRouter;
  readonly shapes: HungCables;
  /** What the other side has */
  plan: ReadonlyMap<string, RoutedRun>;
  drawn: ReadonlyMap<string, RoutedRun>;
}

const byId = (cables: readonly RoutedRun[]): Map<string, RoutedRun> => new Map(cables.map((c) => [c.id, c]));
const changes = (cables: readonly RoutedRun[], sent: ReadonlyMap<string, RoutedRun>): Changed[] => cables.map((c) => (sent.get(c.id) === c ? c.id : c));

/** The arrays of an answer that go to the other thread without a copy */
export function buffersIn(reply: CableReply): ArrayBuffer[] {
  if (!('drawing' in reply) || !reply.drawing) {
    return [];
  }
  const { built, straps } = reply.drawing;
  const shapes: Buffers[] = [...built.values()].flatMap((b: Built) => [...b.values()]);

  return [...new Set([...shapes, ...(straps ? [straps] : [])].flatMap((s) => [s.position.buffer, s.normal.buffer, s.uv.buffer, s.index.buffer]))];
}

export class CableWork {
  private readonly rooms_ = new Map<number, Room>();
  private readonly waiting_: CableMessage[] = [];
  private isBusy_ = false;

  constructor(
    private readonly post_: (reply: CableReply) => void,
    /** Hears of every piece of work, from its start until now */
    private readonly onPiece_?: (start: number) => void
  ) {}

  receive(message: CableMessage): void {
    this.waiting_.push(message);
    if (!this.isBusy_) {
      this.isBusy_ = true;
      void this.work_();
    }
  }

  private async work_(): Promise<void> {
    // Messages that are already on their way come in first, so that no work is done for an old one
    await pause();
    for (let next = this.waiting_.shift(); next; next = this.waiting_.shift()) {
      if ('isEnd' in next) {
        this.rooms_.delete(next.room);
        continue;
      }
      const { id } = next;
      try {
        this.post_((await this.answer_(next)) ?? { id, isVoid: true });
      } catch (error) {
        this.post_({ id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
      }
      await pause();
    }
    this.isBusy_ = false;
  }

  private async answer_({ id, room: key, kind, input, isRounded }: LayRequest): Promise<LayAnswer | undefined> {
    const isOver = (): boolean => this.waiting_.some((w) => w.room === key);
    // The lanes of `route` depend on the changes before, so it does each of them
    if (kind !== 'route' && isOver()) {
      return undefined;
    }
    const start = performance.now();
    let room = this.rooms_.get(key);
    const isNew = !room;
    if (!room) {
      room = { router: new CableRouter(), shapes: new HungCables(isRounded ? roundEdges : undefined), plan: new Map(), drawn: new Map() };
      this.rooms_.set(key, room);
    }
    const from: CableInput = input.kind === 'station' ? stationInput(input) : placedInput(input);
    const { router, shapes } = room;
    this.onPiece_?.(start);
    const slices = <T>(steps: Generator<void, T, void>): Promise<T | undefined> => inSlices(steps, isOver, 8, this.onPiece_);
    let plan: CablePlan | undefined;
    // The first laying of a room is long, whatever it is for
    if (kind === 'settle' || (kind === 'drag' && isNew)) {
      plan = await slices(router.settling(from));
    } else {
      const now = performance.now();
      plan = kind === 'drag' ? router.drag(from) : input.kind === 'placed' ? layPlaced(router, from) : router.route(from);
      this.onPiece_?.(now);
    }
    if (!plan) {
      return undefined;
    }
    let drawing: Drawing | undefined;
    if (kind === 'settle') {
      drawing = await slices(shapes.settling(plan, from));
      if (!drawing) {
        return undefined;
      }
    } else if (kind === 'drag') {
      const now = performance.now();
      drawing = shapes.asLaid(plan);
      this.onPiece_?.(now);
    }
    const answer: LayAnswer = {
      id,
      plan: { ...plan, cables: changes(plan.cables, room.plan) },
      drawing: drawing && { ...drawing, cables: changes(drawing.cables, room.drawn) },
      ms: performance.now() - start,
    };
    room.plan = byId(plan.cables);
    if (drawing) {
      room.drawn = byId(drawing.cables);
    }

    return answer;
  }
}
