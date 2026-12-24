// Runs tasks on a few threads, and gives what each one found.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Tally } from './explore.ts';
import type { Task } from './worker.ts';

export async function performAll(tasks: Task[], threads = Math.min(4, availableParallelism())): Promise<Tally[]> {
  const found: Tally[] = [];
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
    worker.on('message', ({ id, tally, error }: { id: number; tally?: Tally; error?: string }) => {
      if (error) {
        void worker.terminate();
        reject(new Error(error));
        return;
      }
      found[id] = tally!;
      give();
    });
    worker.on('error', reject);
    give();
  });
  await Promise.all(Array.from({ length: Math.min(threads, tasks.length) }, work));
  return found;
}
