// Runs tasks on a few threads, and gives what each one found. What waits on a page that is gone waits for ever, and some of
// it stays in memory, so a thread that has lived enough worlds makes room for another.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Tally } from './explore.ts';
import type { Task } from './worker.ts';

const WORLDS_A_THREAD = 1_000;

export async function performAll(tasks: Task[], threads = Math.min(4, availableParallelism())): Promise<Tally[]> {
  const found: Tally[] = [];
  let next = 0;
  const thread = () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--no-warnings'] });
    let lived = 0;
    const give = () => {
      if (next >= tasks.length || lived >= WORLDS_A_THREAD) {
        void worker.terminate().then(() => resolve());
        return;
      }
      worker.postMessage({ id: next, task: tasks[next] });
      next += 1;
    };
    worker.on('message', ({ id, tally, error }: { id: number; tally?: Tally; error?: string }) => {
      if (error) {
        void worker.terminate();
        reject(new Error(error));
        return;
      }
      found[id] = tally!;
      lived += tally!.worlds;
      give();
    });
    worker.on('error', reject);
    give();
  });
  await Promise.all(Array.from({ length: Math.min(threads, tasks.length) }, async () => {
    while (next < tasks.length) {
      await thread();
    }
  }));
  return found;
}
