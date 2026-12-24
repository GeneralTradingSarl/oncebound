// One of the threads `measure.ts` shares the worlds between. A world takes over the timers of its thread, so each lives
// alone in one.

import { parentPort } from 'node:worker_threads';
import { DEFENCES, SABOTAGED } from './defences.ts';
import { chance, count, emptyTally, explore } from './explore.ts';
import type { Setting, Tally } from './explore.ts';

export type Task = { defence: string } & (
  | { kind: 'every'; setting: Setting; faults: number; start: number[] }
  | { kind: 'chance'; from: number; to: number; rate?: number });

export async function perform(task: Task): Promise<Tally> {
  const defence = [...DEFENCES, ...SABOTAGED].find(({ name }) => name === task.defence)!;
  const tally = emptyTally();
  if (task.kind === 'every') {
    await explore(defence, task.setting, task.faults, (outcome) => count(tally, task.setting, outcome), task.start);
    return tally;
  }
  for (let seed = task.from; seed < task.to; seed += 1) {
    const { setting, outcome } = await chance(defence, seed, task.rate);
    count(tally, setting, outcome);
  }
  return tally;
}

parentPort?.on('message', async ({ id, task }: { id: number; task: Task }) => {
  try {
    parentPort!.postMessage({ id, tally: await perform(task) });
  } catch (error) {
    parentPort!.postMessage({ id, error: String((error as Error).stack ?? error) });
  }
});
