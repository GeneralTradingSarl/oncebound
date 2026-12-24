// The wire between a page and its shop, drawn as dispatchers draw a railway line: the two ends are two rails, time runs
// down, and each message is a line from one to the other, cut where it was lost.

import type { Leg, Watcher } from './shop.ts';

const SVG = 'http://www.w3.org/2000/svg';
const PIXELS_PER_MS = 0.052;
// How long the drawing runs on after the last message, before it waits for the next one.
const REST_MS = 420;
const TOP = 46;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

interface Drawn {
  leg: Leg;
  y: number;
  started: number;
  line: SVGElement;
  head: SVGElement;
  mark?: SVGElement;
  text: SVGElement;
}

function element(name: string, attributes: Record<string, string | number>, words?: string): SVGElement {
  const made = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    made.setAttribute(key, String(value));
  }
  if (words !== undefined) {
    made.textContent = words;
  }
  return made;
}

export class Track implements Watcher {
  private readonly svg: SVGSVGElement;
  // The same story in words, for a visitor who hears the page.
  private readonly told: HTMLElement;
  private readonly legs: Drawn[] = [];
  private readonly rails = [element('line', { class: 'rail' }), element('line', { class: 'rail' })];
  private y = TOP + 22;
  private busyUntil = 0;
  private frame = 0;
  private last = 0;
  private ended = false;

  constructor(svg: SVGSVGElement, told: HTMLElement) {
    this.svg = svg;
    this.told = told;
    svg.replaceChildren(...this.rails, this.station('page', this.left), this.station('shop', this.right));
    told.replaceChildren();
    this.draw();
  }

  // The rails leave room for what the shop writes on its side.
  private get left(): number { return 34; }
  private get right(): number { return Math.max(170, this.svg.clientWidth - 124); }

  end(): void {
    this.ended = true;
    cancelAnimationFrame(this.frame);
  }

  leg(leg: Leg): void {
    if (this.ended) {
      return;
    }
    const fromPage = leg.from === 'page';
    const kind = `${leg.about} ${leg.ends}`;
    const drawn: Drawn = {
      leg, y: this.y, started: performance.now(),
      line: element('line', { class: `leg ${kind}` }),
      head: element('circle', { class: `head ${kind}`, r: 4.5 }),
      // Above its line at the page, and under it at the shop, where the line of the request comes in above.
      text: element('text', { class: `label ${leg.about}`, x: fromPage ? this.left + 9 : this.right - 9,
        y: this.y + (fromPage ? -5 : 19), 'text-anchor': fromPage ? 'start' : 'end' },
      this.right - this.left < 260 && leg.short ? leg.short : leg.label),
    };
    this.svg.append(drawn.line, drawn.head, drawn.text);
    this.legs.push(drawn);
    this.tell(`${fromPage ? 'The page sends' : 'The shop answers'}: ${leg.label}${leg.ends === 'lost' ? ', which is lost' : ''}.`);
    this.busyUntil = Math.max(this.busyUntil, drawn.started + leg.ms + REST_MS);
    this.wake();
  }

  shop(what: string, order?: number): void {
    if (this.ended) {
      return;
    }
    const x = this.right + 12;
    if (order === undefined) {
      this.svg.append(element('text', { class: 'note', x, y: this.y + 4 }, what));
    } else {
      const ticket = element('g', { class: order === 1 ? 'ticket' : 'ticket extra', transform: `translate(${x} ${this.y - 12})` });
      ticket.append(element('path', { d: 'M0 0h92v24H0l4-4-4-4 4-4-4-4 4-4z' }), element('text', { x: 14, y: 16.5 }, `order #${order}`));
      this.svg.append(ticket);
    }
    this.tell(`The shop ${what}${order === undefined ? '' : ` order number ${order}`}.`);
  }

  private tell(words: string): void {
    const line = document.createElement('li');
    line.textContent = words;
    this.told.append(line);
  }

  private station(name: string, x: number): SVGElement {
    const sign = element('g', { class: 'station', transform: `translate(${x} 0)` });
    sign.append(element('rect', { x: -26, y: 10, width: 52, height: 22, rx: 3 }),
      element('text', { y: 25.5, 'text-anchor': 'middle' }, name));
    return sign;
  }

  private wake(): void {
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(() => this.step());
    }
  }

  private step(): void {
    const now = performance.now();
    this.y += Math.min(now, Math.max(this.last, this.busyUntil)) * PIXELS_PER_MS - this.last * PIXELS_PER_MS;
    this.last = now;
    this.draw(now);
    this.frame = now < this.busyUntil && !this.ended ? requestAnimationFrame(() => this.step()) : 0;
  }

  private draw(now = performance.now()): void {
    const { left, right } = this;
    const height = Math.max(250, this.y + 26);
    this.svg.style.height = `${height}px`;
    this.rails.forEach((rail, at) => {
      const x = at === 0 ? left : right;
      Object.entries({ x1: x, x2: x, y1: 32, y2: height }).forEach(([key, value]) => rail.setAttribute(key, String(value)));
    });
    for (const drawn of this.legs) {
      const { leg, y, started, line, head } = drawn;
      const run = calm.matches ? 1 : Math.min(1, (now - started) / leg.ms);
      const [from, to] = leg.from === 'page' ? [left, right] : [right, left];
      const reach = leg.ends === 'lost' ? run / 2 : run;
      const at = { x: from + (to - from) * reach, y: y + leg.ms * PIXELS_PER_MS * run };
      Object.entries({ x1: from, y1: y, x2: at.x, y2: at.y }).forEach(([key, value]) => line.setAttribute(key, String(value)));
      head.setAttribute('cx', String(at.x));
      head.setAttribute('cy', String(at.y));
      if (run === 1 && leg.ends === 'lost' && !drawn.mark) {
        head.remove();
        drawn.mark = element('path', { class: 'lost', d: 'M-5-5 5 5M5-5-5 5' });
        this.svg.append(drawn.mark);
      }
      drawn.mark?.setAttribute('transform', `translate(${at.x} ${at.y})`);
    }
  }
}
