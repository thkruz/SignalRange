/**
 * @file cable-client - Cables laid beside the page
 * @description One worker lays the cables for every room of the page. When it does not work, the same code runs here in
 * small steps. A newer request of a room makes the older ones void.
 */
import type { CableMessage, CableReply, Changed, LayAnswer, LayInput, LayKind, LayRequest } from './cable-work';
import type { Built, Drawing } from './hung-cables';
import type { CablePlan, RoutedRun } from './route-cables';

export interface Laid {
  readonly plan: CablePlan;
  /** What to change in the picture since the last answer that was handed out. `route` makes none. */
  readonly drawing: Drawing | undefined;
  readonly ms: number;
}

/** Something that takes messages for the cable work and answers them */
export interface Backend {
  send(message: CableMessage): void;
  end(): void;
}
export type Open = (onReply: (reply: CableReply) => void, onFailure: (why: string) => void) => Backend;

const inWorker: Open = (onReply, onFailure) => {
  const worker = new Worker(new URL('./cable.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<CableReply>): void => onReply(data);
  worker.onerror = (e): void => {
    e.preventDefault();
    onFailure(e.message || 'it did not start');
  };
  worker.onmessageerror = (): void => onFailure('an answer could not be read');

  return { send: (m) => worker.postMessage(m), end: () => worker.terminate() };
};

const onPage: Open = (onReply, onFailure) => {
  const work = import('./cable-work').then(({ CableWork }) => new CableWork(onReply, (start) => performance.measure('cables:part', { start, end: performance.now() })));
  work.catch((error: unknown) => onFailure(String(error)));

  return { send: (m) => void work.then((w) => w.receive(m)).catch(() => undefined), end: () => undefined };
};

interface Waiting {
  readonly request: LayRequest;
  readonly resolve: (laid: Laid | undefined) => void;
  readonly reject: (error: Error) => void;
}

interface Room {
  latest: number;
  plan: ReadonlyMap<string, RoutedRun>;
  drawn: ReadonlyMap<string, RoutedRun>;
  /** Shapes that came with void answers: the next answer builds on them */
  built: Map<string, Built>;
  straps: Drawing['straps'];
}

const emptyRoom = (latest: number): Room => ({ latest, plan: new Map(), drawn: new Map(), built: new Map(), straps: undefined });

function whole(cables: readonly Changed[], known: ReadonlyMap<string, RoutedRun>): RoutedRun[] {
  return cables.map((c) => {
    const run = typeof c === 'string' ? known.get(c) : c;
    if (!run) {
      throw new Error(`No cable "${String(c)}" from the answers before`);
    }

    return run;
  });
}
const byId = (cables: readonly RoutedRun[]): Map<string, RoutedRun> => new Map(cables.map((c) => [c.id, c]));

/** The cables of one room */
export interface CableRoom {
  /** The full result, or undefined when a newer request or the end of the room came first */
  request(kind: LayKind, input: LayInput, isRounded?: boolean): Promise<Laid | undefined>;
  end(): void;
}

export class CableClient {
  private backend_: Backend | undefined;
  private isOnPage_ = false;
  private readonly waiting_ = new Map<number, Waiting>();
  private readonly rooms_ = new Map<number, Room>();
  private count_ = 0;

  constructor(
    private readonly openWorker_: Open = inWorker,
    private readonly openPage_: Open = onPage,
    private readonly warn_: (text: string) => void = (text) => console.warn(text)
  ) {}

  room(): CableRoom {
    const key = ++this.count_;
    this.rooms_.set(key, emptyRoom(0));

    return {
      request: (kind, input, isRounded) => this.request_({ id: ++this.count_, room: key, kind, input, isRounded }),
      end: () => this.end_(key),
    };
  }

  private request_(request: LayRequest): Promise<Laid | undefined> {
    const room = this.rooms_.get(request.room);
    if (!room) {
      return Promise.resolve(undefined);
    }
    room.latest = request.id;

    return new Promise((resolve, reject) => {
      this.waiting_.set(request.id, { request, resolve, reject });
      this.send_(request);
    });
  }

  private end_(key: number): void {
    if (!this.rooms_.delete(key)) {
      return;
    }
    for (const [id, { request, resolve }] of this.waiting_) {
      if (request.room === key) {
        this.waiting_.delete(id);
        resolve(undefined);
      }
    }
    if (this.backend_) {
      this.send_({ room: key, isEnd: true });
    }
  }

  private send_(message: CableMessage): void {
    try {
      this.backend_ ??= this.open_();
      this.backend_.send(message);
    } catch (error) {
      if (this.isOnPage_) {
        throw error;
      }
      this.fail_(String(error));
    }
  }

  private open_(): Backend {
    const isOnPage = this.isOnPage_;
    // An answer of a worker that was given up is of no use: the page has begun again
    const isNow = (): boolean => isOnPage === this.isOnPage_;

    return (isOnPage ? this.openPage_ : this.openWorker_)(
      (reply) => isNow() && this.onReply_(reply),
      (why) => isNow() && this.fail_(why)
    );
  }

  /** Without the worker, everything that waits is done here from the start */
  private fail_(why: string): void {
    const waiting = [...this.waiting_.values()];
    if (this.isOnPage_) {
      this.waiting_.clear();
      for (const w of waiting) {
        w.reject(new Error(`The cables could not be laid: ${why}`));
      }

      return;
    }
    this.warn_(`The cable worker does not work, so the page lays the cables itself: ${why}`);
    this.backend_?.end();
    this.isOnPage_ = true;
    this.backend_ = undefined;
    for (const [key, { latest }] of this.rooms_) {
      this.rooms_.set(key, emptyRoom(latest));
    }
    for (const { request } of waiting) {
      this.send_(request);
    }
  }

  private onReply_(reply: CableReply): void {
    const waiting = this.waiting_.get(reply.id);
    if (!waiting) {
      return;
    }
    if ('error' in reply && !this.isOnPage_) {
      this.fail_(reply.error);

      return;
    }
    this.waiting_.delete(reply.id);
    const room = this.rooms_.get(waiting.request.room);
    if ('error' in reply) {
      waiting.reject(new Error(reply.error));
    } else if (!room || 'isVoid' in reply) {
      waiting.resolve(undefined);
    } else {
      // Also a void answer is taken in: later ones say only what changed since
      const laid = this.takeIn_(room, reply);
      const isLatest = room.latest === reply.id;
      if (isLatest && laid.drawing) {
        room.built = new Map();
        room.straps = undefined;
      }
      waiting.resolve(isLatest ? laid : undefined);
    }
  }

  private takeIn_(room: Room, { plan, drawing, ms }: LayAnswer): Laid {
    const cables = whole(plan.cables, room.plan);
    room.plan = byId(cables);
    if (!drawing) {
      return { plan: { ...plan, cables }, drawing: undefined, ms };
    }
    const drawn = whole(drawing.cables, room.drawn);
    room.drawn = byId(drawn);
    room.built = new Map([...room.built, ...drawing.built].filter(([id]) => room.drawn.has(id)));
    if (drawing.straps !== undefined) {
      room.straps = drawing.straps;
    }

    return { plan: { ...plan, cables }, drawing: { cables: drawn, built: room.built, straps: room.straps }, ms };
  }
}

/** The one of the page */
export const cableClient = new CableClient();
