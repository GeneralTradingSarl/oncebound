// The simulator, in a thread of the browser. It lives the worlds of the seeds it is given, one after the other, and
// tells each one's story.

import { DEFENCES } from '../sim/defences.ts';
import { chance, WRONGS } from '../sim/explore.ts';
import type { Wrong } from '../sim/explore.ts';
import { show } from '../sim/world.ts';

export interface Ask {
  defence: string;
  seeds: number[];
}

export interface Told {
  defence: string;
  seed: number;
  wrong: Wrong[];
  wanted: number;
  orders: number;
  story: string;
  // What lives it again: node sim/replay.ts <replay>
  replay: string;
}

let last: Promise<void> = Promise.resolve();

async function tell({ defence: name, seeds }: Ask): Promise<void> {
  const defence = DEFENCES.find((each) => each.name === name)!;
  for (const seed of seeds) {
    const { setting, outcome } = await chance(defence, seed);
    postMessage({
      defence: name, seed, wanted: outcome.wanted, orders: outcome.orders, story: show(outcome),
      wrong: WRONGS.filter((each) => outcome.verdict[each]),
      replay: `'${name}' ${setting.habits} ${setting.wanted} ${outcome.list.join(',')}`.trim(),
    } satisfies Told);
  }
}

// One world at a time: each takes over the timers of its thread.
addEventListener('message', ({ data }: MessageEvent<Ask>) => {
  last = last.then(() => tell(data));
});
