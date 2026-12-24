// Lives one world again and tells its story: node sim/replay.ts 'look first' 0 1 0,0,7
//
// The four values are the defence, who the model is (0 to 3, see `HABITS`), how many orders the visitor wants, and the
// world's choices. A world is these four and nothing else, so it is the same each time.

import { Choices } from './choices.ts';
import { DEFENCES, SABOTAGED } from './defences.ts';
import { run, WRONGS } from './explore.ts';
import { show } from './world.ts';

const [name, habits = '0', wanted = '1', list = ''] = process.argv.slice(2);
const defence = [...DEFENCES, ...SABOTAGED].find((each) => each.name === name);
if (!defence) {
  console.error(`Name one of: ${[...DEFENCES, ...SABOTAGED].map((each) => each.name).join(', ')}`);
  process.exit(1);
}
const outcome = await run(defence, { habits: Number(habits), wanted: Number(wanted) },
  new Choices(list.split(',').filter(Boolean).map(Number)));
console.log(show(outcome));
const wrong = WRONGS.filter((each) => outcome.verdict[each]);
console.log(`\n${outcome.wanted} wanted, ${outcome.orders} at the shop: ${wrong.length > 0 ? wrong.join(', ') : 'all is well'}`);
