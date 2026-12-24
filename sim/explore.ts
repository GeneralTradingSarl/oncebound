// Looks for the worlds that go wrong: every one with a few faults, or many with as many faults as chance gives them.

import { Choices, seeded } from './choices.ts';
import type { Defence } from './defences.ts';
import { HABITS } from './people.ts';
import { live } from './world.ts';
import type { Outcome, Verdict } from './world.ts';

// A world is its defence, its people and its choices, and nothing else: the same three give the same world.
export interface Setting {
  habits: number;
  wanted: number;
}

export const SETTINGS: Setting[] = [1, 2].flatMap((wanted) => HABITS.map((_, habits) => ({ habits, wanted })));

export type Wrong = keyof Verdict;
export const WRONGS: Wrong[] = ['doubled', 'misled', 'phantom', 'denied', 'unsure'];

export interface Tally extends Record<Wrong, number> {
  worlds: number;
  // How many went wrong, in one way or in several.
  wrong: number;
  // The first world with the fewest faults that went wrong in each way.
  examples: Partial<Record<Wrong, { setting: Setting; list: number[] }>>;
}

export const emptyTally = (): Tally => (
  { worlds: 0, wrong: 0, doubled: 0, misled: 0, phantom: 0, denied: 0, unsure: 0, examples: {} });

const faultsOf = (list: number[]) => list.filter((value) => value !== 0).length;

export function count(tally: Tally, setting: Setting, { verdict, list }: Outcome): void {
  tally.worlds += 1;
  tally.wrong += WRONGS.some((each) => verdict[each]) ? 1 : 0;
  for (const wrong of WRONGS.filter((each) => verdict[each])) {
    tally[wrong] += 1;
    const example = tally.examples[wrong];
    if (!example || faultsOf(list) < faultsOf(example.list)) {
      tally.examples[wrong] = { setting, list };
    }
  }
}

export function add(tally: Tally, more: Tally): void {
  tally.worlds += more.worlds;
  tally.wrong += more.wrong;
  for (const wrong of WRONGS) {
    tally[wrong] += more[wrong];
    const [mine, theirs] = [tally.examples[wrong], more.examples[wrong]];
    if (theirs && (!mine || faultsOf(theirs.list) < faultsOf(mine.list))) {
      tally.examples[wrong] = theirs;
    }
  }
}

export const run = (defence: Defence, { habits, wanted }: Setting, choices: Choices): Promise<Outcome> => (
  live(defence, habits, wanted, choices));

// The worlds with one fault, by the choices that lead to each, and what goes wrong there.
export async function firstFaults(defence: Defence, setting: Setting): Promise<{ start: number[]; trouble: string }[]> {
  const { choices } = await run(defence, setting, new Choices([]));
  return choices.flatMap(({ what, ways }, at) => ways.slice(1).map((way, index) => (
    { start: [...Array<number>(at).fill(0), index + 1], trouble: `${what} ${way}` })));
}

// Lives the world of `start`, then every world that has up to `faults` more, each exactly once: a world is reached from
// the one without its last fault.
export async function explore(defence: Defence, setting: Setting, faults: number,
  visit: (outcome: Outcome) => void, start: number[] = []): Promise<void> {
  const outcome = await run(defence, setting, new Choices(start));
  visit(outcome);
  if (faults === 0) {
    return;
  }
  for (let at = start.length; at < outcome.choices.length; at += 1) {
    for (let value = 1; value < outcome.choices[at]!.ways.length; value += 1) {
      const next = [...start, ...Array<number>(at - start.length).fill(0), value];
      await explore(defence, setting, faults - 1, visit, next);
    }
  }
}

// The world of one seed: its people, and faults at the rate given, or at one that goes from few to one request in two.
export async function chance(defence: Defence, seed: number, rate?: number): Promise<{ setting: Setting; outcome: Outcome }> {
  const random = seeded(seed);
  const setting = SETTINGS[Math.floor(random() * SETTINGS.length)]!;
  const drawn = 0.05 + random() * 0.45;
  return { setting, outcome: await run(defence, setting, new Choices([], random, rate ?? drawn)) };
}

// The simplest world that still goes wrong the same way: faults are taken out one at a time until each one is needed.
export async function shrink(defence: Defence, setting: Setting, list: number[], wrong: Wrong): Promise<Outcome> {
  let best = await run(defence, setting, new Choices(list));
  for (let at = 0; at < best.list.length; at += 1) {
    if (best.list[at] === 0) {
      continue;
    }
    const without = await run(defence, setting, new Choices(best.list.with(at, 0)));
    if (without.verdict[wrong]) {
      best = without;
      at = -1;
    }
  }
  return best;
}
