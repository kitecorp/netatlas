import type { BrowserContext, Page } from '@playwright/test';
import { setLayoutCookie } from './kind/map';

/**
 * The walks that measure what a page draws against what it lies on, in the theme the page is in.
 *
 * The browser reports raw computed values (getComputedStyle) and the arithmetic runs here, in Node, once. A colour is
 * taken only in the form `rgb()` or `rgba()`, the form the browser computes a colour in today; a colour in any other form gives
 * the entry `<text> | colour not read: <value>`, so a later colour syntax fails the walk loudly rather than pass it.
 * Layers are composited with their alpha, and a ratio is WCAG 2.2's: relative luminance from the sRGB channels, then
 * (lighter + 0.05) / (darker + 0.05).
 *
 * The bounds, each WCAG 2.2's:
 * - text: 4.5 to 1 against what it lies on (contrast, minimum). Large text may go to 3 to 1 there; the walk holds
 *   every text to 4.5, so a heading passes only as body text would.
 * - a focus ring: 3 to 1 against the ground it is drawn on (non-text contrast).
 * - a map's line and a box's edge: 3 to 1 against the map's ground (non-text contrast).
 * - an inactive control's words are left out, as WCAG leaves them out.
 *
 * Text: every element with a direct text child that holds more than spaces, and every SVG `text`, read in its `fill`.
 * Left out and not counted: an element with no box (no client rect, or the browser says it is not drawn, as inside a
 * closed disclosure), `visibility` other than `visible`, a box 1 px or less either way or clipped with
 * `clip-path: inset(50%)` (the visually hidden pattern, which only a screen reader reads), text inside a disabled
 * control, inside `noscript`, `script`, `style`, `template` or `title`, and an element whose opacity, multiplied up its
 * ancestors, is 0. A text's alpha is multiplied by that opacity, and an SVG text's by its `fill-opacity` too.
 *
 * In White the hint text of each empty field is text too: the colour of its `::placeholder` against the field's own
 * ground. Where the browser gives the field's own colour for it, the pseudo-element was not read, and the entry is
 * `<the hint> | hint text not read`: a hint drawn in the colour of what a person types could not be told from it either.
 *
 * The ground: from the element up, each `background-color` composited under the ones above it, until the first opaque
 * one. The body is opaque, so the walk always ends. An SVG text lies first on the label box React Flow draws beside it
 * (`rect.react-flow__edge-textbg`, its `fill` and `fill-opacity`). An element on the way with a `background-image`
 * gives `<text> | ground is a picture`, since a picture's colours cannot be read.
 *
 * Not walked, each for its reason:
 * - `::before` and `::after` content: the browser gives no element for it to start a walk from.
 * - the hint text of an empty field in Dark: the Dark theme's contrast is on a ticket of its own, which keeps the
 *   browser's grey there until it is decided.
 * - a field's own value and the choice a closed list shows: the page holds them in no element's text.
 * - text whose ground is not one of its ancestors: a label placed over another box takes its ancestor's ground, so a
 *   box drawn under it by position is not seen.
 * - a ring cut by an ancestor's `overflow: hidden`: the ring is measured whole.
 * - text under an open dialog's backdrop: measured as if nothing covered it.
 * - the boxes' edges in Dark: their weak edges are on a ticket of their own, apart from this theme.
 */

export type Theme = 'dark' | 'white';

/** Sets the theme of a context before its pages open, through the layout cookie the server reads. */
export async function setThemeCookie(context: BrowserContext, baseURL: string | undefined, theme: Theme): Promise<void> {
  await setLayoutCookie(context, baseURL, `theme=${theme}`);
}

/** What a walk read: how many things it measured, and an entry for each one under its bound. */
export interface Walk {
  readonly measured: number;
  readonly under: readonly string[];
}

/** A colour as the browser computes it, read into its channels, 0 to 255, and its alpha, 0 to 1. */
interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** One element on the way from a text up to the page's root: its own ground, a picture's value, and its parent's place. */
interface Ground {
  readonly colour: string;
  readonly image: string;
  readonly parent: number;
}

/** A layer laid over the elements' grounds before them, as an SVG text's label box. */
interface Layer {
  readonly colour: string;
  readonly alpha: number;
}

const CHANNELS = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/;

/** A computed colour, or null in any form but `rgb()` and `rgba()`. */
function rgbaOf(value: string): Rgba | null {
  const m = CHANNELS.exec(value.trim());
  if (m === null) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

/** `top` laid over an opaque `bottom`. */
const over = (top: Rgba, bottom: Rgba): Rgba => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
});

/** WCAG 2.2's relative luminance of an opaque colour. */
function luminance({ r, g, b }: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.2's contrast ratio of two opaque colours. */
function ratio(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** A ratio as an entry writes it. */
const twoPlaces = (value: number): string => value.toFixed(2);

/**
 * The opaque ground under `start` and its ancestors, the layers before them laid on top, or the reason it cannot be
 * read: a colour in another form, a picture on the way, or no opaque ground at all.
 */
function groundOf(grounds: readonly Ground[], start: number, before: readonly Layer[] = []): Rgba | string {
  const stack: Rgba[] = [];
  const read = (colour: string, alpha: number): Rgba | string => {
    const c = rgbaOf(colour);
    return c === null ? `colour not read: ${colour}` : { ...c, a: c.a * alpha };
  };
  let opaque = false;
  for (const layer of before) {
    const c = read(layer.colour, layer.alpha);
    if (typeof c === 'string') return c;
    stack.push(c);
    if (c.a >= 1) {
      opaque = true;
      break;
    }
  }
  for (let at = start; !opaque && at >= 0; at = grounds[at]?.parent ?? -1) {
    const ground = grounds[at];
    if (ground === undefined) break;
    if (ground.image !== 'none') return 'ground is a picture';
    const c = read(ground.colour, 1);
    if (typeof c === 'string') return c;
    stack.push(c);
    opaque = c.a >= 1;
  }
  const bottom = stack.pop();
  if (!opaque || bottom === undefined) return 'no opaque ground';
  return stack.reduceRight((under, layer) => over(layer, under), bottom);
}

/** A colour laid over its ground, against that ground, or the reason it cannot be read. */
function against(colour: string, alpha: number, ground: Rgba | string): number | string {
  if (typeof ground === 'string') return ground;
  const c = rgbaOf(colour);
  if (c === null) return `colour not read: ${colour}`;
  return ratio(over({ ...c, a: c.a * alpha }, ground), ground);
}

/** The entry for one thing measured, or null when it reads at `least` or more. */
function entry(name: string, measured: number | string, least: number, prefix = ''): string | null {
  if (typeof measured === 'string') return `${name} | ${measured}`;
  return measured < least ? `${name} | ${prefix}${twoPlaces(measured)}` : null;
}

const present = (value: string | null): value is string => value !== null;

/** What the browser reports of one text: its words, its colour and alpha, and where its ground starts. */
interface TextRead {
  readonly text: string;
  readonly colour: string;
  readonly alpha: number;
  readonly ground: number;
  readonly before: readonly Layer[];
  /** For an empty field's hint text: the field's own colour, which the hint's must differ from to have been read. */
  readonly field?: string;
}

/**
 * Every text the page shows, each against what it lies on: an entry `<its first 40 characters> | <ratio>` for each
 * under `least`, 4.5 to 1 unless a row says otherwise.
 */
export async function textUnder(page: Page, least = 4.5): Promise<Walk> {
  const { texts, grounds } = await page.evaluate(async () => {
    // A colour on its way to a new value would be read halfway; an endless animation never ends, so it is not waited for.
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
    const places = new Map<Element, number>();
    const grounds: { colour: string; image: string; parent: number }[] = [];
    const groundOf = (element: Element | null): number => {
      if (element === null) return -1;
      const known = places.get(element);
      if (known !== undefined) return known;
      const style = getComputedStyle(element);
      const at = grounds.length;
      places.set(element, at);
      grounds.push({ colour: style.backgroundColor, image: style.backgroundImage, parent: -1 });
      const parent = groundOf(element.parentElement);
      grounds[at] = { colour: style.backgroundColor, image: style.backgroundImage, parent };
      return at;
    };
    const opacityOf = (element: Element): number => {
      let product = 1;
      for (let e: Element | null = element; e !== null; e = e.parentElement) product *= Number(getComputedStyle(e).opacity);
      return product;
    };
    const firstWords = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 40);
    const svg = 'http://www.w3.org/2000/svg';
    const texts: { text: string; colour: string; alpha: number; ground: number; before: { colour: string; alpha: number }[]; field?: string }[] = [];
    for (const element of document.body.querySelectorAll('*')) {
      const inSvg = element.namespaceURI === svg;
      if (inSvg && element.localName !== 'text') continue;
      const own = inSvg
        ? (element.textContent ?? '')
        : [...element.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent ?? '')
            .join('');
      if (!/\S/.test(own)) continue;
      if (element.closest('noscript, script, style, template, title') !== null) continue;
      if (element.closest(':disabled') !== null) continue;
      const style = getComputedStyle(element);
      if (element.getClientRects().length === 0 || !element.checkVisibility()) continue;
      if (style.visibility !== 'visible') continue;
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1 || style.clipPath === 'inset(50%)') continue;
      const opacity = opacityOf(element);
      if (opacity === 0) continue;
      const before: { colour: string; alpha: number }[] = [];
      if (inSvg) {
        const label = element.parentElement?.querySelector(':scope > rect.react-flow__edge-textbg');
        if (label) {
          const labelStyle = getComputedStyle(label);
          before.push({ colour: labelStyle.fill, alpha: Number(labelStyle.fillOpacity) });
        }
      }
      texts.push({
        text: firstWords(own),
        colour: inSvg ? style.fill : style.color,
        alpha: opacity * (inSvg ? Number(style.fillOpacity) : 1),
        ground: groundOf(element),
        before,
      });
    }
    if (document.documentElement.dataset.theme === 'white') {
      for (const field of document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="hidden"]), textarea')) {
        const hint = field.placeholder;
        if (hint.trim() === '' || field.value !== '' || field.matches(':disabled')) continue;
        const style = getComputedStyle(field);
        if (field.getClientRects().length === 0 || !field.checkVisibility() || style.visibility !== 'visible') continue;
        const box = field.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1 || style.clipPath === 'inset(50%)') continue;
        const opacity = opacityOf(field);
        if (opacity === 0) continue;
        texts.push({ text: firstWords(hint), colour: getComputedStyle(field, '::placeholder').color, alpha: opacity, ground: groundOf(field), before: [], field: style.color });
      }
    }
    return { texts, grounds };
  });
  const under = (texts as readonly TextRead[])
    .map((t) => (t.field !== undefined && t.field === t.colour ? `${t.text} | hint text not read` : entry(t.text, against(t.colour, t.alpha, groundOf(grounds, t.ground, t.before)), least)))
    .filter(present);
  return { measured: texts.length, under };
}

/** How many ring walks this worker has made: each marks the controls it reads under a key of its own. */
let walks = 0;

/** What the browser reports of one control the focus reached: its name, its ring, and where the ring's ground starts. */
interface RingRead {
  readonly name: string;
  readonly style: string;
  readonly width: number;
  readonly colour: string;
  readonly ground: number;
}

/** A ring walk, which also says whether it went round the whole page before its cap. */
export interface RingWalk extends Walk {
  /**
   * True when the walk reached every control Tab reaches: the focus came back to the first control, or left the last one
   * for no control at all, or the page has none. False when the cap of presses ended it first, as on a page with more
   * stops than the cap or a focus caught in a loop that never comes back: its controls past that point were never read.
   */
  readonly complete: boolean;
}

/**
 * The most Tab presses a ring walk makes. The longest page the journeys open is the Policy map with every kind of line on,
 * its legend and a drawer open, where React Flow makes every box and every line a Tab stop: about 20 boxes with their
 * links, some 60 lines, the drawer's links and folds, the toolbar, the legend and the menu, under 200 stops. The Access
 * Tree's leaves, one button per subject and grant of the cluster's own bindings, are the other long list. 600 is three
 * times the larger estimate; a walk that still stops says how many controls it read, which is where to set it from.
 */
export const RING_WALK_CAP = 600;

/**
 * The focus rings of the controls Tab reaches, from the page's top: up to `presses` presses, stopping when the focus
 * comes back to the first control it reached, or leaves the last one for none. Each control is read once. `<name> | no ring` for a control with no
 * outline; `<name> | ring <ratio>` for a ring under 3 to 1 against the ground it is drawn on: its parent's when it lies
 * outside the control (an offset of 0 or more), the control's own when it lies inside (a negative offset). `<name>` is
 * the control's `aria-label`, else its label's or its own words' first 40 characters, else its tag. `measured` counts the controls reached.
 */
export async function ringsUnseen(page: Page, presses = RING_WALK_CAP): Promise<RingWalk> {
  // The body takes the focus for a moment, which puts the start of Tab's walk at the page's top; it gives up the
  // tabindex at once, so the page is as it was.
  await page.evaluate(() => {
    const body = document.body;
    const had = body.getAttribute('tabindex');
    body.setAttribute('tabindex', '-1');
    body.focus({ preventScroll: true });
    if (had === null) body.removeAttribute('tabindex');
    else body.setAttribute('tabindex', had);
  });
  // A key of this walk's own, so a second walk of the same page reads every control again.
  walks += 1;
  const seenKey = `netatlasRingWalk${walks}`;
  const rings: RingRead[] = [];
  const grounds: Ground[] = [];
  let complete = false;
  // Presses that found no control before the first one did: two mean the page has none to reach.
  let nothing = 0;
  for (let press = 0; press < presses && !complete; press += 1) {
    await page.keyboard.press('Tab');
    const read = await page.evaluate(
      async ({ seenKey, order, offset }) => {
        const control = document.activeElement;
        if (control === null || control === document.body || control === document.documentElement) return { kind: 'none' as const };
        const seen = Reflect.get(control, seenKey) as number | undefined;
        if (seen !== undefined) return { kind: seen === 0 ? ('back' as const) : ('again' as const) };
        Reflect.set(control, seenKey, order);
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
            .map((a) => a.finished.catch(() => undefined)),
        );
        const style = getComputedStyle(control);
        const words = (control.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
        // A field's words are its label's, which it does not hold itself.
        const labels = 'labels' in control && control.labels instanceof NodeList ? [...control.labels] : [];
        const labelled = labels.map((l) => l.textContent ?? '').join(' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        const name = control.getAttribute('aria-label') ?? (labelled !== '' ? labelled : words === '' ? control.localName : words);
        const inside = Number.parseFloat(style.outlineOffset) < 0;
        // The ring's ground, from the control or its parent up to the root, numbered from where this read starts.
        const chain: { colour: string; image: string; parent: number }[] = [];
        for (let e: Element | null = inside ? control : control.parentElement; e !== null; e = e.parentElement) {
          const s = getComputedStyle(e);
          chain.push({ colour: s.backgroundColor, image: s.backgroundImage, parent: e.parentElement === null ? -1 : offset + chain.length + 1 });
        }
        return { kind: 'read' as const, name, style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth), colour: style.outlineColor, chain };
      },
      { seenKey, order: rings.length, offset: grounds.length },
    );
    if (read.kind === 'back') complete = true;
    if (read.kind === 'none') {
      nothing += 1;
      complete = rings.length > 0 || nothing === 2;
    }
    if (read.kind !== 'read') continue;
    rings.push({ name: read.name, style: read.style, width: read.width, colour: read.colour, ground: read.chain.length === 0 ? -1 : grounds.length });
    grounds.push(...read.chain);
  }
  const under = rings
    .map((r) => (r.style === 'none' || !(r.width > 0) ? `${r.name} | no ring` : entry(r.name, against(r.colour, 1, groundOf(grounds, r.ground)), 3, 'ring ')))
    .filter(present);
  return { measured: rings.length, under, complete };
}

/**
 * How far a ring walk went, as a row compares it: `every control`, or the number of controls it read before the cap,
 * which a failure prints, so a run that stops early says where to set the cap.
 */
export const ringWalkEnd = (walk: RingWalk): string => (walk.complete ? 'every control' : `stopped at the cap after ${walk.measured} controls`);

/** What the browser reports of one drawn line: its edge's spoken label, its stroke, its arrowhead's fill, and its map's ground. */
interface LineRead {
  readonly label: string;
  readonly stroke: string;
  readonly arrowhead: string | null;
  readonly ground: number;
}

/** Every line drawn on the page's maps, as the browser computes it. */
async function readLines(page: Page): Promise<{ readonly lines: readonly LineRead[]; readonly grounds: readonly Ground[] }> {
  return page.evaluate(() => {
    const places = new Map<Element, number>();
    const grounds: { colour: string; image: string; parent: number }[] = [];
    const groundOf = (element: Element | null): number => {
      if (element === null) return -1;
      const known = places.get(element);
      if (known !== undefined) return known;
      const style = getComputedStyle(element);
      const at = grounds.length;
      places.set(element, at);
      grounds.push({ colour: style.backgroundColor, image: style.backgroundImage, parent: -1 });
      grounds[at] = { colour: style.backgroundColor, image: style.backgroundImage, parent: groundOf(element.parentElement) };
      return at;
    };
    const lines: { label: string; stroke: string; arrowhead: string | null; ground: number }[] = [];
    for (const path of document.querySelectorAll('path.react-flow__edge-path')) {
      if (path.getClientRects().length === 0 || !path.checkVisibility()) continue;
      const marker = /^url\(\s*['"]?#(.+?)['"]?\s*\)$/.exec(path.getAttribute('marker-end') ?? '');
      const head = marker?.[1] === undefined ? null : document.getElementById(marker[1])?.querySelector('polyline');
      lines.push({
        label: path.closest('.react-flow__edge')?.getAttribute('aria-label') ?? '(an edge with no label)',
        stroke: getComputedStyle(path).stroke,
        arrowhead: head ? getComputedStyle(head).fill : null,
        ground: groundOf(path.closest('.react-flow')),
      });
    }
    return { lines, grounds };
  });
}

/**
 * Each map line against the ground of the map it is drawn on: an entry `<the edge's aria-label> | <ratio>` for each
 * under `least`, 3 to 1 unless a row says otherwise.
 */
export async function linesUnder(page: Page, least = 3): Promise<Walk> {
  const { lines, grounds } = await readLines(page);
  return { measured: lines.length, under: lines.map((l) => entry(l.label, against(l.stroke, 1, groundOf(grounds, l.ground)), least)).filter(present) };
}

/**
 * Each line whose arrowhead is painted another colour than the line: `<the edge's aria-label> | arrowhead <fill>, line
 * <stroke>`. Every line of both maps ends in an arrowhead, so a line whose `marker-end` names no marker the page holds is
 * an entry too, `<the edge's aria-label> | no arrowhead`: a marker id that no longer matches what the edges point at
 * would otherwise read no arrowhead and pass. `measured` counts the arrowheads read.
 */
export async function arrowheadsOff(page: Page): Promise<Walk> {
  const { lines } = await readLines(page);
  const same = (a: string, b: string) => {
    const [x, y] = [rgbaOf(a), rgbaOf(b)];
    return x !== null && y !== null && x.r === y.r && x.g === y.g && x.b === y.b && x.a === y.a;
  };
  const under = lines
    .map((l) => (l.arrowhead === null ? `${l.label} | no arrowhead` : same(l.arrowhead, l.stroke) ? null : `${l.label} | arrowhead ${l.arrowhead}, line ${l.stroke}`))
    .filter(present);
  return { measured: lines.filter((l) => l.arrowhead !== null).length, under };
}

/** The drawn lines' colours as the browser computes them, sorted, each once. */
export async function lineColours(page: Page): Promise<readonly string[]> {
  const { lines } = await readLines(page);
  return [...new Set(lines.map((l) => l.stroke))].sort();
}

/**
 * Each workload box on the maps against the map's ground: the box's top edge (`border-top-color`, laid over the box's
 * own ground, as the browser paints a border over its background) against the ground of the map under the box. An
 * entry `<the box's workload> | edge <ratio>` for each under `least`, 3 to 1 unless a row says otherwise. A box with no
 * top border is told by its own ground alone.
 */
export async function boxEdgesUnder(page: Page, least = 3): Promise<Walk> {
  const { boxes, grounds } = await page.evaluate(() => {
    const places = new Map<Element, number>();
    const grounds: { colour: string; image: string; parent: number }[] = [];
    const groundOf = (element: Element | null): number => {
      if (element === null) return -1;
      const known = places.get(element);
      if (known !== undefined) return known;
      const style = getComputedStyle(element);
      const at = grounds.length;
      places.set(element, at);
      grounds.push({ colour: style.backgroundColor, image: style.backgroundImage, parent: -1 });
      grounds[at] = { colour: style.backgroundColor, image: style.backgroundImage, parent: groundOf(element.parentElement) };
      return at;
    };
    const boxes: { name: string; edge: string; edgeShown: boolean; own: string; ground: number }[] = [];
    for (const box of document.querySelectorAll('.react-flow [data-workload]')) {
      if (box.getClientRects().length === 0 || !box.checkVisibility()) continue;
      const style = getComputedStyle(box);
      boxes.push({
        name: box.getAttribute('data-workload') ?? '',
        edge: style.borderTopColor,
        edgeShown: style.borderTopStyle !== 'none' && Number.parseFloat(style.borderTopWidth) > 0,
        own: style.backgroundColor,
        ground: groundOf(box.parentElement),
      });
    }
    return { boxes, grounds };
  });
  const under = boxes.map((b) => entry(b.name, boxEdge(b.edgeShown ? b.edge : null, b.own, groundOf(grounds, b.ground)), least, 'edge ')).filter(present);
  return { measured: boxes.length, under };
}

/** A box's top edge, its border laid over its own ground, or its own ground where it has no border, against the map's ground. */
function boxEdge(edge: string | null, own: string, map: Rgba | string): number | string {
  if (typeof map === 'string') return map;
  const fill = rgbaOf(own);
  if (fill === null) return `colour not read: ${own}`;
  const ground = over(fill, map);
  if (edge === null) return ratio(ground, map);
  const border = rgbaOf(edge);
  return border === null ? `colour not read: ${edge}` : ratio(over(border, ground), map);
}
