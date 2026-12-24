// Time inside a simulated world. While a world runs, the timers, the clock and the randomness of the globals are its own,
// so the code of AI Connect and of the MCP SDK waits its 60 seconds in no time, and always in the same order.

const real = {
  setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
  now: Date.now, random: Math.random,
};

// Lets everything the world has already started run as far as it goes: one turn of the real event loop, after which no
// promise is left to settle.
const turn: () => Promise<void> = (() => {
  if (typeof setImmediate === 'function') {
    return () => new Promise<void>((resolve) => { setImmediate(resolve); });
  }
  const channel = new MessageChannel();
  const waiting: (() => void)[] = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return () => new Promise<void>((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
})();

// A browser reads the body of a message on another thread, so a turn may pass before its text is there.
const READS = ['text', 'json', 'arrayBuffer'] as const;
const BODIES = [Request.prototype, Response.prototype];
const readers = BODIES.map((body) => READS.map((read) => body[read]));

interface Timer {
  id: number;
  at: number;
  run: () => void;
  every?: number;
}

// 10:00 on a Monday, so a timeline reads well.
const START = Date.UTC(2027, 0, 4, 10);

export class Clock {
  now = START;
  private timers: Timer[] = [];
  private ids = 0;
  private touched = 0;
  private reading = 0;

  get elapsed(): number {
    return this.now - START;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => { this.set(resolve, ms); });
  }

  // Runs `main` to its end in this clock's time, with randomness from `random`.
  async run<T>(main: () => Promise<T>, random: () => number): Promise<T> {
    this.takeOver(random);
    try {
      let ended: { value: T } | { error: unknown } | undefined;
      main().then((value) => { ended = { value }; }, (error: unknown) => { ended = { error }; });
      for (;;) {
        await this.quiet();
        if (ended) {
          break;
        }
        const next = this.next();
        if (!next) {
          throw new Error('This world stands still: it is not over, and nothing is due.');
        }
        this.now = Math.max(this.now, next.at);
        next.run();
      }
      if ('error' in ended) {
        throw ended.error;
      }
      return ended.value;
    } finally {
      this.giveBack();
    }
  }

  // Turns until two in a row leave the timers as they were, with no body being read.
  private async quiet(): Promise<void> {
    for (let still = 0, seen = this.touched; still < 2; still += 1) {
      await turn();
      if (this.touched !== seen || this.reading > 0) {
        seen = this.touched;
        still = -1;
      }
    }
  }

  private set(run: () => void, ms = 0, every?: number): number {
    this.touched += 1;
    this.ids += 1;
    this.timers.push({ id: this.ids, at: this.now + Math.max(0, Number(ms) || 0), run, every });
    return this.ids;
  }

  private clear(id: unknown): void {
    this.touched += 1;
    const wanted = typeof id === 'object' && id !== null ? Number(id) : id;
    this.timers = this.timers.filter((timer) => timer.id !== wanted);
  }

  // The timer due first, and the one set first among those due at once.
  private next(): Timer | undefined {
    const next = this.timers.reduce<Timer | undefined>((first, timer) => (
      !first || timer.at < first.at || (timer.at === first.at && timer.id < first.id) ? timer : first), undefined);
    if (next) {
      this.timers = this.timers.filter((timer) => timer !== next);
      if (next.every !== undefined) {
        this.timers.push({ ...next, at: next.at + Math.max(1, next.every) });
      }
    }
    return next;
  }

  private takeOver(random: () => number): void {
    // Node's timers are objects a caller may `unref`, so these are too.
    const handle = (id: number) => Object.assign(Object(id), { ref: () => id, unref: () => id, hasRef: () => true });
    Object.assign(globalThis, {
      setTimeout: (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => (
        handle(this.set(() => run(...args), ms))),
      setInterval: (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => (
        handle(this.set(() => run(...args), ms, ms))),
      clearTimeout: (id: unknown) => this.clear(id),
      clearInterval: (id: unknown) => this.clear(id),
    });
    Date.now = () => this.now;
    Math.random = random;
    const bytes = <Buffer extends ArrayBufferView>(buffer: Buffer): Buffer => {
      const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      view.forEach((_, at) => { view[at] = Math.floor(random() * 256); });
      return buffer;
    };
    Object.defineProperty(crypto, 'getRandomValues', { value: bytes, configurable: true, writable: true });
    BODIES.forEach((body, at) => READS.forEach((name, which) => {
      const read = readers[at]![which]! as () => Promise<unknown>;
      const clock = this;
      Object.assign(body, { [name](this: Request) {
        clock.reading += 1;
        return read.call(this).finally(() => { clock.reading -= 1; });
      } });
    }));
  }

  private giveBack(): void {
    const { now, random, ...timers } = real;
    Object.assign(globalThis, timers);
    Date.now = now;
    Math.random = random;
    delete (crypto as { getRandomValues?: unknown }).getRandomValues;
    BODIES.forEach((body, at) => READS.forEach((name, which) => {
      Object.assign(body, { [name]: readers[at]![which] });
    }));
  }
}
