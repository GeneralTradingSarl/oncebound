// The figures and the tables say what was measured: here they are held against its numbers.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { drawAll } from '../figures/figures.ts';
import { totalOf } from '../figures/troubles.ts';
import type { Rates } from '../figures/rates.ts';
import type { Troubles } from '../figures/troubles.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const drawn = await drawAll();
const troubles: Troubles = JSON.parse(read('figures/troubles.json'));
// The same four numbers for every world with up to two faults, or three.
const faults: { run: string; two: Troubles[string]; three: Troubles[string] } = JSON.parse(read('figures/faults.json'));
const rates: Rates = JSON.parse(read('figures/rates.json'));
const pages = { 'README.md': read('README.md'), 'docs/protocol.md': read('docs/protocol.md') };

// The numbers of the row of a table that begins with these words.
const numbersOf = (page: string, words: string) => page.split('\n').find((line) => line.startsWith(`| ${words}`))!
  .slice(words.length + 2).match(/\d[\d,]*/g)!.map((each) => Number(each.replaceAll(',', '')));

describe('the figures', () => {
  it('are drawn from the numbers beside them', () => {
    for (const [file, svg] of Object.entries(drawn)) {
      assert.ok(read(`figures/${file}`) === svg, `figures/${file} is out of date: npm run figures`);
    }
  });

  it('leave out on a phone a column that repeats another', () => {
    for (const row of Object.values(troubles)) {
      const [card, token] = [row['approval card'], row['one time token']].map((cell) => cell && [cell[0], cell[1], cell[3]]);
      assert.deepEqual(token, card);
    }
  });

  it('are described in their own words, and have a narrow version for a phone', () => {
    const shown = Object.values(pages).flatMap((page) => [...page.matchAll(
      /srcset="\S*figures\/(\S+)">\s*<img src="\S*figures\/(\S+)\.svg" width="880" alt="([^"]+)">/g)]);
    assert.equal(shown.length, Object.keys(drawn).length / 2);
    for (const [, narrow, name, alt] of shown) {
      assert.equal(narrow, `${name}-narrow.svg`);
      assert.equal(alt, drawn[`${name}.svg`]!.match(/<title>(.+)<\/title>/)![1]);
    }
  });
});

describe('the words and the tables', () => {
  it('give what each defence lets through', () => {
    const rows = {
      'Approval card': 'approval card', 'One time token': 'one time token', 'No repeat within a minute': 'one minute window',
      'A key for each call': 'one key per call', 'Lost reads as unknown': 'look first', 'All five together': 'all five',
      'All five, and the model': 'all five, no look',
      '**Oncebound**': 'Oncebound', '**Oncebound, and the model': 'Oncebound, no look',
    };
    for (const [words, defence] of Object.entries(rows)) {
      const [worlds, , , wrong] = totalOf(troubles, defence);
      const [worldsWithTwo, , , wrongWithTwo] = faults.two[defence]!;
      assert.deepEqual(numbersOf(pages['README.md'], words), [wrong, worlds, wrongWithTwo, worldsWithTwo], words);
    }
  });

  it('leave Oncebound at zero, whatever the model does', () => {
    for (const defence of ['Oncebound', 'Oncebound, no look']) {
      const [worlds, ...wrong] = faults.three[defence]!;
      assert.ok(pages['README.md'].includes(worlds.toLocaleString('en')), defence);
      assert.deepEqual([...wrong, ...Object.values(rates.rates).map((at) => at[defence])].filter((each) => each !== 0), []);
    }
  });

  it('link to the runs their numbers come from', () => {
    for (const { run } of [JSON.parse(read('figures/browsers.json')), faults, rates]) {
      assert.ok(pages['README.md'].includes(run), run);
    }
  });

  it('give what gets past Oncebound without one of its rules', () => {
    const rows = {
      'Nothing |': 'Oncebound', 'Rule 2:': 'forgets on reload', 'Rule 3:': 'keeps the entry apart', 'Rule 4:': 'closes nothing',
    };
    const [worlds] = numbersOf(pages['docs/protocol.md'], 'Taken out |');
    assert.deepEqual(totalOf(troubles, 'Oncebound, no look'), [worlds, 0, 0, 0]);
    for (const [words, defence] of Object.entries(rows)) {
      const [all, doubled] = totalOf(troubles, defence);
      assert.equal(all, worlds);
      assert.deepEqual(numbersOf(pages['docs/protocol.md'], words), [doubled], words);
    }
  });
});
