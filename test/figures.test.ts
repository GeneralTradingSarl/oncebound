// The figures and the tables say what was measured: here they are held against its numbers.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { drawAll } from '../figures/figures.ts';
import { totalOf } from '../figures/troubles.ts';
import type { Troubles } from '../figures/troubles.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const drawn = await drawAll();
const troubles: Troubles = JSON.parse(read('figures/troubles.json'));
const pages = { 'README.md': read('README.md'), 'docs/protocol.md': read('docs/protocol.md') };

// The numbers of the row of a table that begins with these words.
const numbersOf = (page: string, words: string) => page.split('\n').find((line) => line.startsWith(`| ${words}`))!
  .slice(words.length + 2).match(/\d+/g)!.map(Number);

describe('the figures', () => {
  it('are drawn from the numbers beside them', () => {
    for (const [file, svg] of Object.entries(drawn)) {
      assert.ok(read(`figures/${file}`) === svg, `figures/${file} is out of date: npm run figures`);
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

describe('the tables', () => {
  it('give what each defence lets through', () => {
    const rows = {
      'Approval card': 'approval card', 'One time token': 'one time token', 'No repeat within a minute': 'one minute window',
      'Lost reads as unknown': 'look first', 'All four together': 'all four', '**Oncebound**': 'Oncebound',
    };
    for (const [words, defence] of Object.entries(rows)) {
      assert.deepEqual(numbersOf(pages['README.md'], words), totalOf(troubles, defence).slice(0, 3), words);
    }
  });

  it('give what gets past Oncebound without one of its rules', () => {
    const rows = {
      'Nothing |': 'Oncebound', 'Rule 2:': 'forgets on reload', 'Rule 3:': 'keeps the entry apart', 'Rule 4:': 'closes nothing',
    };
    const [worlds] = numbersOf(pages['docs/protocol.md'], 'Taken out |');
    for (const [words, defence] of Object.entries(rows)) {
      const [all, doubled] = totalOf(troubles, defence);
      assert.equal(all, worlds);
      assert.deepEqual(numbersOf(pages['docs/protocol.md'], words), [doubled], words);
    }
  });
});
