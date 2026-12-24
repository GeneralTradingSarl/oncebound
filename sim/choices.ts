// Everything chance decides in a world, in the order it is asked. A choice of 0 is always the uneventful one, so the same
// list is the same world, and a list with more zeros is a simpler one.

export interface Choice {
  what: string;
  // Every way it could go.
  ways: readonly string[];
  value: number;
}

export class Choices {
  readonly taken: Choice[] = [];
  private readonly script: readonly number[];
  private readonly chance: (() => number) | null;
  private readonly rate: number;

  // The choices of `script`, then those of `chance`, each one eventful with the probability `rate`, or 0 without it.
  constructor(script: readonly number[], chance: (() => number) | null = null, rate = 0) {
    this.script = script;
    this.chance = chance;
    this.rate = rate;
  }

  draw(what: string, ways: readonly string[]): number {
    const at = this.taken.length;
    const value = at < this.script.length ? Math.min(this.script[at]!, ways.length - 1) : this.byChance(ways.length);
    this.taken.push({ what, ways, value });
    return value;
  }

  get list(): number[] {
    const values = this.taken.map((choice) => choice.value);
    return values.slice(0, values.findLastIndex((value) => value !== 0) + 1);
  }

  private byChance(of: number): number {
    return this.chance && this.chance() < this.rate ? 1 + Math.floor(this.chance() * (of - 1)) : 0;
  }
}

// A seeded generator of numbers in [0, 1): sfc32, which passes the usual statistical tests and fits in a few lines.
export function seeded(seed: number): () => number {
  let [a, b, c, count] = [seed | 0, (seed * 0x9e3779b9) | 0, 0xdeadbeef | 0, 1];
  const next = () => {
    const t = (((a + b) | 0) + count) | 0;
    count = (count + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let round = 0; round < 12; round += 1) {
    next();
  }
  return next;
}
