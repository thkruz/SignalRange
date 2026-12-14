/**
 * @file Seeded Gaussian noise for the FM channel model. Pure TypeScript.
 */

/** Seeded xorshift32 uniform plus Box-Muller Gaussian, so renders are reproducible. */
export class GaussianSource {
  private state_: number;
  private spare_ = 0;
  private hasSpare_ = false;

  constructor(seed = 0x9e3779b9) {
    this.state_ = seed >>> 0 || 1;
  }

  uniform(): number {
    let x = this.state_;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state_ = x >>> 0;

    return (this.state_ + 0.5) / 4294967296;
  }

  /** Standard normal sample. */
  next(): number {
    if (this.hasSpare_) {
      this.hasSpare_ = false;

      return this.spare_;
    }
    const u = this.uniform();
    const v = this.uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    const a = 2 * Math.PI * v;
    this.spare_ = r * Math.sin(a);
    this.hasSpare_ = true;

    return r * Math.cos(a);
  }
}
