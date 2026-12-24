// What the figures are drawn with. A README shows a picture without loading its fonts, so the letters are outlines.

import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';

export const INK = {
  board: '#1a211f', tile: '#222a27', line: '#3a4541', rail: '#7d8c84', text: '#eef1ea', soft: '#a5b1aa',
  lit: '#fbf4dc', asking: '#7fd6bf', red: '#ff6a5f', amber: '#ffbc42', green: '#5adc93',
};

const font = (file: string) => opentype.parse(new Uint8Array(readFileSync(
  new URL(`../node_modules/@fontsource/${file}-normal.woff`, import.meta.url))).buffer);
const FACES = {
  plain: font('b612/files/b612-latin-400'), bold: font('b612/files/b612-latin-700'),
  mono: font('b612-mono/files/b612-mono-latin-400'), monoBold: font('b612-mono/files/b612-mono-latin-700'),
};

export interface Hand {
  size?: number;
  face?: keyof typeof FACES;
  fill?: string;
  anchor?: 'start' | 'middle' | 'end';
  // Degrees the words are turned by, around where they are anchored.
  angle?: number;
  // Room kept clear around the letters, where they cross a line.
  clear?: boolean;
}

const round = (value: number) => String(Math.round(value * 10) / 10);

export class Sheet {
  readonly width: number;
  // The id of each letter used, and its outline.
  private readonly letters = new Map<string, string>();
  private readonly outlines = new Map<string, string>();
  private readonly marks: string[] = [];

  constructor(width: number) {
    this.width = width;
  }

  add(...marks: string[]): void {
    this.marks.push(...marks);
  }

  widthOf(words: string, { size = 14, face = 'plain' }: Hand = {}): number {
    return FACES[face].getAdvanceWidth(words, size);
  }

  // Writes on the baseline `y`, and gives where the words end.
  write(words: string, x: number, y: number, hand: Hand = {}): number {
    const { size = 14, face = 'plain', fill = INK.text, anchor = 'start', angle = 0, clear = false } = hand;
    const width = this.widthOf(words, hand);
    const back = anchor === 'end' ? width : anchor === 'middle' ? width / 2 : 0;
    const turn = angle * Math.PI / 180;
    const [left, base] = [x - back * Math.cos(turn), y - back * Math.sin(turn)];
    const { unitsPerEm } = FACES[face];
    const placed: string[] = [];
    FACES[face].forEachGlyph(words, 0, 0, unitsPerEm, {}, (glyph, at) => {
      const outline = glyph.getPath(0, 0, unitsPerEm).toPathData(0);
      if (outline) {
        const id = this.letters.get(`${face} ${glyph.index}`) ?? `l${this.letters.size}`;
        this.letters.set(`${face} ${glyph.index}`, id);
        this.outlines.set(id, outline);
        placed.push(`<use href="#${id}"${at ? ` x="${Math.round(at)}"` : ''}/>`);
      }
    });
    const halo = clear ? ` stroke="${INK.board}" stroke-width="${Math.round(5 * unitsPerEm / size)}" stroke-linejoin="round" paint-order="stroke"` : '';
    this.add(`<g fill="${fill}"${halo} transform="translate(${round(left)} ${round(base)})${angle ? ` rotate(${round(angle)})` : ''}`
      + ` scale(${+(size / unitsPerEm).toFixed(5)})">${placed.join('')}</g>`);
    return left + width;
  }

  // The board everything lies on, and what lies on it.
  svg(height: number, says: string): string {
    const letters = [...this.outlines].map(([id, outline]) => `<path id="${id}" d="${outline}"/>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${height}" viewBox="0 0 ${this.width} ${height}" role="img">
<title>${says.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title>
<defs><pattern id="tiles" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="${INK.tile}"/></pattern>
${letters.join('\n')}</defs>
<rect width="${this.width}" height="${height}" rx="10" fill="${INK.board}"/><rect width="${this.width}" height="${height}" rx="10" fill="url(#tiles)"/>
${this.marks.join('\n')}
</svg>
`;
  }
}

// Lamps, as many of each kind as there are worlds that ended so. `dots` holds the middle of each.
export type Lamp = 'doubled' | 'wrong' | 'well';

export function lamps(kind: Lamp, dots: [number, number][], size = 1): string {
  if (dots.length === 0) {
    return '';
  }
  const path = `<path d="${dots.map(([x, y]) => `M${round(x)} ${round(y)}h0`).join('')}" fill="none" stroke-linecap="round"`;
  const disc = (width: number, ink: string, opacity = 1) => (
    `${path} stroke="${ink}" stroke-width="${round(width * size)}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`);
  return kind === 'doubled' ? disc(5.6, INK.red)
    : kind === 'well' ? disc(4.4, INK.rail) + disc(2.6, INK.board)
    : disc(5.6, INK.amber) + `<path d="${dots.map(([x, y]) => (
      `M${round(x)} ${round(y - 3 * size)}h${round(3 * size)}v${round(6 * size)}h${round(-3 * size)}z`)).join('')}" fill="${INK.board}"/>`;
}

// A ticket the shop prints for each order. Those after the first are orders nobody asked for.
export function ticket(x: number, y: number, width: number, height: number, extra: boolean): string {
  const notch = height / 6;
  return `<path d="M${round(x)} ${round(y)}h${round(width)}v${round(height)}h${round(-width)}`
    + `${`l${round(notch)} ${round(-notch)} ${round(-notch)} ${round(-notch)}`.repeat(3)}z" fill="${extra ? INK.red : INK.lit}"/>`;
}
