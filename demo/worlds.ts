// The simulator's board: a row of lamps for each defence, one lamp for each world, and the story of the one that is
// chosen. The worlds are lived here, in threads of the visitor's browser.

import { DEFENCES } from '../sim/defences.ts';
import type { Wrong } from '../sim/explore.ts';
import type { Ask, Told } from './worker.ts';

// Four full lines of lamps, on a wide screen and on a narrow one.
const WORLDS = matchMedia('(max-width: 700px)').matches ? 56 : 120;
const THREADS = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
const AT_ONCE = 12;

interface Row {
  lamps: HTMLButtonElement[];
  told: Map<number, Told>;
  count: HTMLElement;
}

const NAMES: Record<string, string> = {
  'approval card': 'Approval card', 'one time token': 'One time token', 'one minute window': 'One minute window',
  'one key per call': 'One key per call', 'look first': 'Look first', 'all five': 'All five',
  'all five, no look': 'All five, no look', Oncebound: 'Oncebound',
};

const WORDS: Record<Wrong, string> = {
  doubled: 'an order nobody asked for',
  misled: 'the visitor was told an order had failed, and the shop had it',
  phantom: 'the visitor was told of an order the shop does not have',
  denied: 'an order the visitor wanted was never placed',
  unsure: 'the shop has an order the visitor was never told of',
};

// Red when the shop holds an order nobody asked for, and amber for everything else that is wrong.
const stateOf = ({ wrong }: Told) => (wrong.includes('doubled') ? 'doubled' : wrong.length > 0 ? 'wrong' : 'well');
const wordsOf = ({ orders, wanted, wrong }: Told) => (
  `${orders} at the shop for ${wanted} asked: ${wrong.map((each) => WORDS[each]).join(', and ') || 'all is well'}`);

export function showWorlds(board: HTMLElement, story: HTMLElement, again: HTMLButtonElement): () => void {
  const rows = new Map<string, Row>();
  let threads: Worker[] = [];
  // World 6160 is one of the few, about one in 300, where all five pieces of advice fail with a careful model. The page
  // says that it starts where one of them is.
  let first = 6130;
  // Whether the visitor chose the story that shows.
  let chosen = false;

  for (const { name, says } of DEFENCES) {
    const row = document.createElement('section');
    row.className = 'row';
    row.dataset.defence = name;
    row.innerHTML = '<h3></h3><p class="says"></p><p class="count" role="status"></p><div class="lamps"></div>';
    row.querySelector('h3')!.textContent = NAMES[name]!;
    row.querySelector('.says')!.textContent = `${says[0]!.toUpperCase()}${says.slice(1)}.`;
    const lamps = Array.from({ length: WORLDS }, (_, at) => {
      const lamp = document.createElement('button');
      lamp.type = 'button';
      lamp.className = 'lamp';
      lamp.disabled = true;
      lamp.tabIndex = at === 0 ? 0 : -1;
      lamp.addEventListener('click', () => choose(name, at, true));
      return lamp;
    });
    const line = row.querySelector<HTMLElement>('.lamps')!;
    line.append(...lamps);
    // One stop of the Tab key for a row, and the arrows inside it.
    line.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      const next = step && lamps[lamps.indexOf(event.target as HTMLButtonElement) + step];
      if (next && !next.disabled) {
        event.preventDefault();
        (event.target as HTMLElement).tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
        next.click();
      }
    });
    rows.set(name, { lamps, told: new Map(), count: row.querySelector('.count')! });
    board.append(row);
  }

  function choose(name: string, at: number, byHand: boolean): void {
    const told = rows.get(name)!.told.get(at);
    if (!told) {
      return;
    }
    chosen ||= byHand;
    board.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    rows.get(name)!.lamps[at]!.ariaPressed = 'true';
    story.querySelector('h3')!.textContent = `World ${told.seed}, ${NAMES[name]!.toLowerCase().replace('oncebound', 'Oncebound')}`;
    story.querySelector('.outcome')!.textContent = `${wordsOf(told)}.`;
    story.dataset.state = stateOf(told);
    story.querySelector('code')!.textContent = `node sim/replay.ts ${told.replay}`;
    let orders = 0;
    story.hidden = false;
    story.querySelector('ol')!.replaceChildren(...told.story.split('\n').map((line) => {
      const [, time, who, what] = line.match(/^\s*(\S+)\s+(\S+)\s+(.*)$/)!;
      const item = document.createElement('li');
      item.dataset.who = who;
      orders += what!.startsWith('writes order') ? 1 : 0;
      if (what!.startsWith('writes order') && orders > told.wanted) {
        item.className = 'extra';
      }
      item.append(...[time!, who!, what!].map((words) => {
        const cell = document.createElement('span');
        cell.textContent = words;
        return cell;
      }));
      return item;
    }));
    if (byHand) {
      story.scrollIntoView({ block: 'nearest' });
    }
  }

  // The defence that failed the least has the most to tell, and an order nobody asked for says more than a wrong word.
  function chooseOne(): void {
    const failures = [...rows].map(([name, { told }]) => (
      { name, found: [...told].filter(([, each]) => stateOf(each) !== 'well') }))
      .filter(({ found }) => found.length > 0).sort((one, other) => one.found.length - other.found.length);
    const [least] = failures;
    if (least) {
      const [at] = least.found.find(([, each]) => stateOf(each) === 'doubled') ?? least.found[0]!;
      choose(least.name, at, false);
    }
  }

  function light(told: Told): void {
    const row = rows.get(told.defence)!;
    const at = told.seed - first;
    row.told.set(at, told);
    const lamp = row.lamps[at]!;
    lamp.disabled = false;
    lamp.dataset.state = stateOf(told);
    lamp.ariaLabel = `World ${told.seed}: ${wordsOf(told)}`;
    const count = (state: string) => [...row.told.values()].filter((each) => stateOf(each) === state).length;
    const [doubled, wrong] = [count('doubled'), count('wrong')];
    row.count.textContent = `${doubled + wrong} of ${row.told.size} went wrong`;
    row.count.dataset.state = doubled > 0 ? 'doubled' : wrong > 0 ? 'wrong' : 'well';
  }

  function live(): void {
    threads.forEach((thread) => thread.terminate());
    chosen = false;
    again.disabled = true;
    for (const row of rows.values()) {
      row.told.clear();
      row.lamps.forEach((lamp) => {
        lamp.disabled = true;
        lamp.ariaPressed = null;
        delete lamp.dataset.state;
      });
      row.count.textContent = '';
    }
    const asks: Ask[] = [];
    for (let from = first; from < first + WORLDS; from += AT_ONCE) {
      const seeds = Array.from({ length: Math.min(AT_ONCE, first + WORLDS - from) }, (_, at) => from + at);
      asks.push(...DEFENCES.map(({ name }) => ({ defence: name, seeds })));
    }
    let left = WORLDS * DEFENCES.length;
    threads = Array.from({ length: THREADS }, () => {
      const thread = new Worker('worker.js');
      let due = 0;
      const next = () => {
        const ask = asks.shift();
        if (ask) {
          due = ask.seeds.length;
          thread.postMessage(ask);
        } else {
          thread.terminate();
        }
      };
      thread.addEventListener('message', ({ data }: MessageEvent<Told>) => {
        light(data);
        due -= 1;
        left -= 1;
        if (left === 0) {
          again.disabled = false;
          if (!chosen) {
            chooseOne();
          }
        }
        if (due === 0) {
          next();
        }
      });
      next();
      return thread;
    });
  }

  again.addEventListener('click', () => {
    first += WORLDS;
    live();
  });
  return live;
}
