import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Choices, seeded } from '../sim/choices.ts';
import { Clock } from '../sim/clock.ts';
import { DEFENCES, SABOTAGED } from '../sim/defences.ts';
import { chance, count, emptyTally, explore, run, SETTINGS, shrink } from '../sim/explore.ts';
import { FATES } from '../sim/network.ts';
import { show } from '../sim/world.ts';

const defence = (name: string) => [...DEFENCES, ...SABOTAGED].find((each) => each.name === name)!;

describe('the clock', () => {
  it('waits an hour in no time, in the order the timers are due', async () => {
    const clock = new Clock();
    const heard: string[] = [];
    const before = performance.now();
    await clock.run(async () => {
      setTimeout(() => heard.push(`hour ${clock.elapsed}`), 3_600_000);
      setTimeout(() => heard.push(`second ${clock.elapsed}`), 1_000);
      const never = setTimeout(() => heard.push('never'), 500);
      clearTimeout(never);
      await clock.sleep(3_600_001);
    }, seeded(1));
    assert.deepEqual(heard, ['second 1000', 'hour 3600000']);
    assert.ok(performance.now() - before < 1_000);
  });

  it('gives the globals back, also after a world that fails', async () => {
    const before = [globalThis.setTimeout, Date.now, Math.random, crypto.getRandomValues];
    await assert.rejects(new Clock().run(async () => { throw new Error('the end'); }, seeded(1)), /the end/);
    assert.deepEqual([globalThis.setTimeout, Date.now, Math.random, crypto.getRandomValues], before);
  });

  it('says so when a world stands still', async () => {
    await assert.rejects(new Clock().run(() => new Promise(() => {}), seeded(1)), /stands still/);
  });
});

describe('a world', () => {
  it('is the same each time, from its seed and from its choices', async () => {
    for (const name of ['approval card', 'all four', 'Oncebound']) {
      for (let seed = 0; seed < 12; seed += 1) {
        const { setting, outcome } = await chance(defence(name), seed);
        const again = await chance(defence(name), seed);
        const replayed = await run(defence(name), setting, new Choices(outcome.list));
        assert.equal(show(again.outcome), show(outcome));
        assert.equal(show(replayed), show(outcome));
      }
    }
  });

  it('is calm without a fault: one order, one approval, one receipt', async () => {
    for (const { name } of DEFENCES) {
      const { verdict, orders, timeline } = await run(defence(name), { habits: 0, wanted: 1 }, new Choices([]));
      assert.ok(Object.values(verdict).every((wrong) => !wrong), name);
      assert.equal(orders, 1);
      assert.equal(timeline.filter(({ what }) => what.startsWith('approves')).length, 1);
    }
  });

  it('shrinks to the faults it needs', async () => {
    const list = [0, 0, 1, 0, 0, 0, 0, 2];
    const { verdict, list: needed } = await shrink(defence('approval card'), { habits: 0, wanted: 1 }, list, 'doubled');
    assert.ok(verdict.doubled);
    assert.deepEqual(needed, [0, 0, 1]);
  });
});

describe('the worlds that once went wrong', () => {
  // In both, the checks on an order that went through are cut short, and the visitor gives up and asks for another one.
  const worlds: [string, number, number[]][] = [
    ['every check is cut by a reload', 1,
      [0, 0, 11, 0, 0, 0, 4, 0, 11, 0, 0, 0, 0, 2, 8, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1]],
    ['the check is cut by a reload, and the next page can\'t reach the shop', 3, [0, 0, 12, 2, 0, 0, 0, 12, 1]],
  ];
  for (const [says, habits, list] of worlds) {
    it(`leave one order for each one wanted when ${says}`, async () => {
      const { verdict, orders } = await run(defence('Oncebound'), { habits, wanted: 2 }, new Choices(list));
      assert.equal(orders, 2);
      assert.deepEqual(verdict, { doubled: false, misled: false, phantom: false, denied: false, unsure: false });
    });
  }
});

describe('every world with one fault', () => {
  async function tallyOf(name: string) {
    const tally = emptyTally();
    for (const setting of SETTINGS) {
      await explore(defence(name), setting, 1, (outcome) => count(tally, setting, outcome));
    }
    return tally;
  }

  it('leaves Oncebound with nothing wrong', async () => {
    const { worlds, examples } = await tallyOf('Oncebound');
    assert.ok(worlds >= SETTINGS.length * FATES.length);
    assert.deepEqual(examples, {});
  });

  for (const { name, says } of SABOTAGED) {
    it(`catches the one that ${name}: ${says}`, async () => {
      assert.ok((await tallyOf(name)).doubled > 0);
    });
  }
});
