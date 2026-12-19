/**
 * Builds the simulated stations' programmes off the stream's thread (sim-tells-6).
 *
 * A station's programme takes 0.4 to 3.8 s to build. Built inside `SceneRenderer.render`, it stopped the simulated radio's
 * stream for that long on the first view of a station: the waterfall stood still and the retune mark stayed on screen
 * longer than on a real radio. The builder worker (sim-programme-builder.worker.ts) holds its own copy of the programme
 * tracks and builds one programme per request; the io worker adopts each result into its tracks. The scene renders
 * without a station until its programme arrives, then fades it in.
 */
import { buildProgrammeTracks, type ProgrammeClip, type ProgrammeTracks } from './sim-programme';
import type { ProgrammeFormat, StationProgramme } from './sim-programme-formats';

export type BuildJob = { kind: 'programme'; format: ProgrammeFormat; stereo: boolean; variant?: string } | { kind: 'neighbour'; neighbour: 'music-hot' | 'music-soft' };

export type BuilderRequest = { type: 'init'; clip: ProgrammeClip; nfmPeriodS: number } | { type: 'build'; job: BuildJob };

export type BuilderReply = { type: 'built'; job: BuildJob; programme: StationProgramme; ms: number } | { type: 'error'; job: BuildJob | null; message: string };

/**
 * The buffers a reply hands over instead of copying: the programme's own loops (tens of MB each). Copied, every programme
 * was held twice (here and in the io worker) and copied on both threads. The talk loop music stations share stays: this
 * worker keeps it for the next station.
 */
export function replyTransfer(reply: BuilderReply): ArrayBuffer[] {
  if (reply.type !== 'built') {
    return [];
  }
  const p = reply.programme;
  const own = new Set<ArrayBuffer>();
  for (const a of [p.mid, p.side, p.alt?.mid, p.alt?.side]) {
    if (a && a.buffer instanceof ArrayBuffer && a.buffer !== p.talk?.buffer) {
      own.add(a.buffer);
    }
  }

  return [...own];
}

/** The builder worker's side: one request in, at most one reply out. */
export function handleBuilderRequest(state: { tracks: ProgrammeTracks | null }, req: BuilderRequest): BuilderReply | null {
  if (req.type === 'init') {
    state.tracks = buildProgrammeTracks(req.clip, req.nfmPeriodS);

    return null;
  }
  const { job } = req;
  if (!state.tracks) {
    return { type: 'error', job, message: 'The programme builder has no programme audio.' };
  }
  const t = performance.now();
  try {
    const programme = job.kind === 'programme' ? state.tracks.programme(job.format, job.stereo, job.variant) : state.tracks.neighbour(job.neighbour);

    return { type: 'built', job, programme, ms: performance.now() - t };
  } catch (e) {
    return { type: 'error', job, message: String(e) };
  }
}

export interface BuilderWorkerLike {
  postMessage(m: BuilderRequest): void;
  onmessage: ((e: { data: BuilderReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
}

/** The io worker's side: one job in flight at a time, so the source can pick the most urgent next job when it asks. */
export class ProgrammeBuilderClient {
  private inFlight_ = false;
  private failed_ = false;
  /** Total ms the builder spent building (diagnostics). */
  builtMs = 0;
  /** Jobs finished so far, and the ms the last one took: the source rests the builder after each job (simulated-rtlsdr.ts). */
  finished = 0;
  lastMs = 0;

  constructor(
    private readonly worker_: BuilderWorkerLike,
    private readonly tracks_: ProgrammeTracks,
    clip: ProgrammeClip,
    nfmPeriodS: number,
    private readonly onFail_: (message: string) => void
  ) {
    worker_.onmessage = (e): void => {
      const r = e.data;
      this.inFlight_ = false;
      if (r.type === 'built') {
        const { job } = r;
        if (job.kind === 'programme') {
          this.tracks_.adopt(job.format, job.stereo, job.variant, r.programme);
        } else {
          this.tracks_.adoptNeighbour(job.neighbour, r.programme);
        }
        this.builtMs += r.ms;
        this.lastMs = r.ms;
        this.finished++;
      } else {
        this.fail_(r.message);
      }
    };
    worker_.onerror = (): void => this.fail_('The programme builder worker stopped.');
    worker_.postMessage({ type: 'init', clip, nfmPeriodS });
  }

  /** True while a job is in flight, or for good after a failure (the source then builds in place). */
  get busy(): boolean {
    return this.inFlight_ || this.failed_;
  }

  get failed(): boolean {
    return this.failed_;
  }

  request(job: BuildJob): void {
    if (this.busy) {
      return;
    }
    this.inFlight_ = true;
    this.worker_.postMessage({ type: 'build', job });
  }

  dispose(): void {
    this.worker_.terminate();
  }

  private fail_(message: string): void {
    if (this.failed_) {
      return;
    }
    this.failed_ = true;
    this.inFlight_ = false;
    this.onFail_(message);
  }
}
