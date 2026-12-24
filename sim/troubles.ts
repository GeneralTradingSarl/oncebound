// What gets past each defence: every world with one fault, by what goes wrong in it.
//
//   node sim/troubles.ts [--json]

import { DEFENCES, SABOTAGED } from './defences.ts';
import { add, emptyTally, firstFaults, SETTINGS } from './explore.ts';
import type { Tally } from './explore.ts';
import { performAll } from './pool.ts';
import type { Task } from './worker.ts';

const worlds: { task: Task; trouble: string }[] = [];
for (const defence of [...DEFENCES, ...SABOTAGED]) {
  for (const setting of SETTINGS) {
    const task = { kind: 'every', defence: defence.name, setting, faults: 0 } as const;
    worlds.push({ task: { ...task, start: [] }, trouble: 'nothing' });
    for (const { start, trouble } of await firstFaults(defence, setting)) {
      worlds.push({ task: { ...task, start }, trouble });
    }
  }
}

const found = await performAll(worlds.map(({ task }) => task));
const table: Record<string, Record<string, Tally>> = {};
worlds.forEach(({ task, trouble }, at) => {
  add((table[trouble] ??= {})[task.defence] ??= emptyTally(), found[at]!);
});

if (process.argv.includes('--json')) {
  // For each trouble and each defence: the worlds, those with an order nobody asked for, those where the visitor is told
  // that an order failed and the shop has it, and all of those that went wrong.
  const rows = Object.entries(table).map(([trouble, by]) => `  ${JSON.stringify(trouble)}: {${Object.entries(by)
    .map(([name, { worlds: all, doubled, misled, wrong }]) => `${JSON.stringify(name)}: ${JSON.stringify([all, doubled, misled, wrong])}`)
    .join(', ')}}`);
  console.log(`{\n${rows.join(',\n')}\n}`);
} else {
  const width = Math.max(...Object.keys(table).map((trouble) => trouble.length)) + 2;
  const names = [...DEFENCES, ...SABOTAGED].map(({ name }) => name);
  console.log(`${''.padEnd(width)}${names.map((name) => name.padEnd(name.length + 2)).join('')}`);
  for (const [trouble, by] of Object.entries(table)) {
    console.log(trouble.padEnd(width) + names.map((name) => (
      by[name] ? `${by[name].wrong} of ${by[name].worlds}` : '').padEnd(name.length + 2)).join(''));
  }
}
