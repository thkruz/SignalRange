/** Longer than this and the page was away, or its tab hidden */
const AWAY_MS = 1000;

/** How long the graphics card takes to finish a picture: one picture at a time, asked about at every frame */
export class CardWatch {
  private fence_: WebGLSync | null = null;
  private since_ = 0;
  private ms_ = 0;

  constructor(private readonly gl_: WebGL2RenderingContext) {}

  /** Right after drawing */
  drawn(now: number): void {
    if (this.fence_) return;
    this.fence_ = this.gl_.fenceSync(this.gl_.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.since_ = now;
    this.gl_.flush();
  }

  /** At the start of a frame: the time of the last finished picture, or of the one still being drawn when that is longer */
  read(now: number): number {
    if (!this.fence_) return this.ms_;
    const ms = now - this.since_;
    const isDone = this.gl_.getSyncParameter(this.fence_, this.gl_.SYNC_STATUS) !== this.gl_.UNSIGNALED;
    if (!isDone && ms <= AWAY_MS) return Math.max(this.ms_, ms);
    this.gl_.deleteSync(this.fence_);
    this.fence_ = null;
    this.ms_ = ms > AWAY_MS ? 0 : ms;

    return this.ms_;
  }
}
