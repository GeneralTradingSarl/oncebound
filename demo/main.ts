// The page: two of AI Connect's own chats that meet the same trouble, and the board of the simulator.

import { playWallet } from './wallet.ts';
import { openShop } from './shop.ts';
import type { Fate, Shop } from './shop.ts';
import { Track } from './track.ts';
import { showWorlds } from './worlds.ts';

const TROUBLES: Record<string, { fates: Fate[]; says: string }> = {
  restart: { fates: ['again', 'again'],
    says: 'Twice, the shop writes the order and its connection dies before the answer leaves. The browser sends the '
      + 'request again by itself, as Chrome, Edge and Firefox do. One approval is enough for all of it.' },
  lost: { fates: ['lost'],
    says: 'The shop writes the order, and its answer is lost. The page hears "Failed to fetch".' },
  late: { fates: ['late'],
    says: 'The page hears "Failed to fetch", and the request reaches the shop a moment later.' },
  silence: { fates: ['silence'],
    says: 'The shop writes the order, then nothing gets through for a few seconds.' },
  nothing: { fates: [], says: 'Everything arrives. Both chats do the same, with the same requests.' },
};
const ORDER = 'Order one pair of wool socks';

const find = <Found extends Element>(selector: string, inside: ParentNode = document) => (
  inside.querySelector<Found>(selector)!);

class Lane {
  readonly system: string;
  private readonly section: HTMLElement;
  private readonly guarded: boolean;
  private shop: Shop | null = null;
  private track: Track | null = null;
  // How many orders the visitor asked for, and what the chat said last.
  private asked = 0;
  private said = '';

  constructor(name: 'alone' | 'once') {
    this.section = find(`[data-lane="${name}"]`);
    this.guarded = name === 'once';
    this.system = `You help the visitors of the shop ${this.guarded ? 'that keeps its word' : 'next door'}.`;
  }

  // A new shop with no order, a new way to it, and a chat that remembers nothing.
  open(fates: Fate[]): HTMLElement {
    this.track?.end();
    const track = this.track = new Track(find('svg', this.section), find('.told', this.section));
    this.asked = 0;
    this.said = '';
    const shop: Shop = openShop(this.guarded, [...fates], {
      leg: (leg) => track.leg(leg),
      shop: (what, order) => {
        track.shop(what, order);
        this.show();
      },
    });
    this.shop = shop;
    const chat = document.createElement('aiconnect-chat');
    chat.setAttribute('system', this.system);
    chat.setAttribute('heading', 'Ask the shop');
    chat.setAttribute('suggestions', JSON.stringify([ORDER]));
    chat.setAttribute('tool-labels', JSON.stringify({ place_order: 'Place an order', check_last_actions: 'Check the last order' }));
    Object.assign(chat, { tools: shop.tools, approval: { mode: 'ask', rules: [{ tool: 'place_order', effect: 'ask' }] } });
    find('.chat', this.section).replaceChildren(chat);
    this.show();
    return chat;
  }

  hears(question: string, answer: string): void {
    if (question) {
      this.asked += /did (it|my order)/i.test(question) ? 0 : 1;
      this.said = '';
    }
    this.said = answer || this.said;
    this.show();
  }

  show(): void {
    const [approved, orders] = [this.shop!.approved(), this.shop!.orders()];
    find('.approved b', this.section).textContent = String(approved);
    find('.approved span', this.section).textContent = approved === 1 ? 'approval' : 'approvals';
    find('.orders b', this.section).textContent = String(orders);
    find('.orders span', this.section).textContent = orders === 1 ? 'order at the shop' : 'orders at the shop';
    const denied = /not placed/.test(this.said) && orders >= this.asked && orders > 0;
    const [state, words] = this.asked === 0 ? ['idle', '']
      : orders > this.asked ? ['wrong', `${this.asked === 1 ? 'One was' : `${this.asked} were`} asked for.`]
      : denied ? ['wrong', 'The chat says it was not placed.']
      : this.said && orders === this.asked ? ['right', 'The chat gives its receipt.']
      : ['busy', ''];
    this.section.dataset.state = state;
    find('.verdict', this.section).textContent = words!;
  }
}

const lanes = [new Lane('alone'), new Lane('once')];
playWallet({ thinkMs: 450, heard(messages, answer) {
  const last = messages.at(-1)!;
  const lane = lanes.find(({ system }) => String(messages[0]!.content).includes(system));
  lane?.hears(last.role === 'user' ? String(last.content) : '', answer);
} });

const troubles = find<HTMLFormElement>('#trouble');
const chosen = () => TROUBLES[String(new FormData(troubles).get('trouble'))]!;

function open(): HTMLElement[] {
  // A chat keeps its conversation for the tab, and Oncebound its calls. A new shop knows neither.
  for (const key of Object.keys(sessionStorage)) {
    if (/^(aiconnect:chat:|oncebound:)/.test(key)) {
      sessionStorage.removeItem(key);
    }
  }
  find('#trouble-says').textContent = chosen().says;
  return lanes.map((lane) => lane.open(chosen().fates));
}

troubles.addEventListener('change', open);
find('#order').addEventListener('click', () => {
  find('.lanes').scrollIntoView({ block: 'start' });
  for (const chat of open()) {
    const ask = () => {
      const suggestion = chat.shadowRoot?.querySelector<HTMLButtonElement>('.aic-suggestion');
      if (suggestion) {
        suggestion.click();
      } else {
        requestAnimationFrame(ask);
      }
    };
    ask();
  }
});
open();

const live = showWorlds(find('#board'), find('#story'), find('#again'));
const seen = new IntersectionObserver((entries) => {
  if (entries.some(({ isIntersecting }) => isIntersecting)) {
    seen.disconnect();
    live();
  }
}, { rootMargin: '200px' });
seen.observe(find('#board'));
