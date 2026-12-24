// Runs tasks on a few threads, and adds up what they find.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { add, emptyTally } from './explore.ts';
import type { Tally } from './explore.ts';
import type { Task } from './worker.ts';

export async function performAll(tasks: Task[], threads = Math.min(4, availableParallelism())): Promise<Tally> {
  const total = emptyTally();
  let next = 0;
  const work = () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { execArgv: ['--no-warnings'] });
    const give = () => {
      if (next >= tasks.length) {
        void worker.terminate().then(() => resolve());
        return;
      }
      worker.postMessage({ id: next, task: tasks[next] });
      next += 1;
    };
    worker.on('message', ({ tally, error }: { tally?: Tally; error?: string }) => {
      if (error) {
        void worker.terminate();
        reject(new Error(error));
        return;
      }
      add(total, tally!);
      give();
    });
    worker.on('error', reject);
    give();
  });
  await Promise.all(Array.from({ length: Math.min(threads, tasks.length) }, work));
  return total;
}
