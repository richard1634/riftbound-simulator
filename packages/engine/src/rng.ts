/**
 * Seeded PRNG using a simple mulberry32 algorithm.
 * Deterministic: same seed always produces the same sequence.
 * Essential for replays and bot training.
 */
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  /** Returns a float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6D2B79F5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns an integer in [min, max] (inclusive). */
  nextInt(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Fisher-Yates shuffle of an array. Returns a new array. */
  shuffle<T>(array: readonly T[]): T[] {
    const result = [...array];
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    return result;
  }

  /** Get current state for serialization. */
  getState(): number {
    return this.state;
  }

  /** Create from serialized state. */
  static fromState(state: number): SeededRNG {
    const rng = new SeededRNG(0);
    rng.state = state;
    return rng;
  }
}
