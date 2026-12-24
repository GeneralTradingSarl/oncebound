// Compares the defences, world by world.
//
//   node sim/measure.ts                                  every defence, in every world with one fault and in 500 others
//   node sim/measure.ts --only Oncebound --faults 2      every world with up to two faults
//   node sim/measure.ts --only Oncebound --faults 3 --shard 1/8 --seeds 0
//   node sim/measure.ts --seeds 2000 --rate 0.1          2,000 worlds where one time in ten, what can go wrong does
//
// Ends with an error when Oncebound goes wrong, or when a sabotaged one doesn't: a simulator that can't see a broken
// defence proves nothing about a sound one.

import { parseArgs } from 'node:util';
import { ALL, SABOTAGED } from './defences.ts';
import type { Defence } from './defences.ts';
import { add, emptyTally, firstFaults, SETTINGS, shrink, WRONGS } from './explore.ts';
import type { Tally } from './explore.ts';
import { performAll } from './pool.ts';
import type { Task } from './worker.ts';

const { values } = parseArgs({ options: {
  only: { type: 'string', multiple: true },
  faults: { type: 'string', default: '1' },
  seeds: { type: 'string', default: '500' },
  rate: { type: 'string' },
  shard: { type: 'string', default: '1/1' },
  json: { type: 'boolean', default: false },
} });
const faults = Number(values.faults);
const seeds = Number(values.seeds);
const rate = values.rate === undefined ? undefined : Number(values.rate);
const [shard, shards] = values.shard.split('/').map(Number) as [number, number];

// Every world with up to `faults` faults, cut where the first fault falls.
async function everyWorld(defence: Defence): Promise<Task[]> {
  const tasks: Task[] = [];
  for (const setting of SETTINGS) {
    tasks.push({ kind: 'every', defence: defence.name, setting, faults: 0, start: [] });
    for (const { start } of faults > 0 ? await firstFaults(defence, setting) : []) {
      tasks.push({ kind: 'every', defence: defence.name, setting, faults: faults - 1, start });
    }
  }
  return tasks;
}

function chanceWorlds({ name }: Defence): Task[] {
  const step = 50;
  return Array.from({ length: Math.ceil(seeds / step) }, (_, at) => (
    { kind: 'chance', defence: name, from: at * step, to: Math.min(seeds, (at + 1) * step), rate }));
}

const mine = (tasks: Task[]) => tasks.filter((_, at) => at % shards === shard - 1);
const share = (count: number, worlds: number) => (count === 0 ? '0'
  : `${count} (${count / worlds < 0.001 ? '<0.1' : (100 * count / worlds).toFixed(1)}%)`);

async function report(label: string, defence: Defence, tasks: Task[]): Promise<Tally> {
  if (tasks.length === 0) {
    return emptyTally();
  }
  const started = Date.now();
  const tally = emptyTally();
  (await performAll(tasks)).forEach((found) => add(tally, found));
  const cells = WRONGS.map((wrong) => share(tally[wrong], tally.worlds).padEnd(14));
  console.log(`${defence.name.padEnd(22)} ${label.padEnd(10)} ${String(tally.worlds).padStart(8)}  ${cells.join('')}`
    + `${Math.round((Date.now() - started) / 1000)}s`);
  for (const wrong of WRONGS) {
    const example = tally.examples[wrong];
    if (example) {
      const { list } = await shrink(defence, example.setting, example.list, wrong);
      console.log(`    ${wrong}: node sim/replay.ts '${defence.name}' ${example.setting.habits} ${example.setting.wanted} `
        + `${list.join(',')}`);
    }
  }
  return tally;
}

const chosen = ALL.filter(({ name }) => !values.only || values.only.includes(name));
const upTo = `${faults} fault${faults === 1 ? '' : 's'}`;
console.log(`${'defence'.padEnd(22)} ${'worlds'.padEnd(10)} ${'lived'.padStart(8)}  `
  + WRONGS.map((wrong) => wrong.padEnd(14)).join(''));
const totals: Record<string, Tally> = {};
for (const defence of chosen) {
  const total = totals[defence.name] = emptyTally();
  add(total, await report(`to ${upTo}`, defence, mine(await everyWorld(defence))));
  add(total, await report('by chance', defence, mine(chanceWorlds(defence))));
}
if (values.json) {
  console.log(JSON.stringify(totals));
}

const wrongs = (name: string) => WRONGS.reduce((sum, wrong) => sum + (totals[name]?.[wrong] ?? 0), 0);
const failed = [
  ...['Oncebound', 'Oncebound, no look'].filter((name) => wrongs(name) > 0).map((name) => `${name}: something went wrong.`),
  ...(shards > 1 ? [] : SABOTAGED.filter(({ name }) => totals[name] && wrongs(name) === 0)
    .map(({ name }) => `The simulator did not notice an Oncebound that ${name}.`)),
];
failed.forEach((line) => console.error(line));
process.exitCode = failed.length > 0 ? 1 : 0;
