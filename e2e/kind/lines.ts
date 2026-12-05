import type { Locator } from '@playwright/test';

/**
 * The lines each element's text is drawn on, as `[text, lines]` sorted by text, each line the characters set on it
 * left to right. Each character is read where the browser set it (a Range's client rectangle), so the lines are the
 * page as drawn rather than its markup or any style rule; a space a line ends at is not drawn, so it is not read.
 * It waits for the page's fonts first: until they load, a fallback face sets the text at other widths.
 */
export async function drawnLinesOf(texts: Locator): Promise<(readonly [string, readonly string[]])[]> {
  const drawn = await texts.evaluateAll(async (els) => {
    await document.fonts.ready;
    return els.map((e): [string, string[]] => {
      const placed: { char: string; top: number; left: number; height: number }[] = [];
      const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? '';
        for (let i = 0; i < text.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const box = [...range.getClientRects()].find((r) => r.width > 0);
          if (box) placed.push({ char: text.charAt(i), top: box.top, left: box.left, height: box.height });
        }
      }
      // Characters on one line share their top; one that starts below the middle of the line before starts a new line.
      placed.sort((a, b) => a.top - b.top || a.left - b.left);
      const lines: string[] = [];
      let nextLineFrom = -Infinity;
      for (const p of placed) {
        if (p.top >= nextLineFrom) {
          lines.push('');
          nextLineFrom = p.top + p.height / 2;
        }
        lines[lines.length - 1] += p.char;
      }
      return [e.textContent ?? '', lines];
    });
  });
  return drawn.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The box an element's content is drawn in, its text where the browser set it: a word too long for its box runs past
 * the element's own box, so a check that the words stay inside something reads this, not the element's box.
 */
export async function drawnContentBox(target: Locator): Promise<{ readonly x: number; readonly width: number }> {
  return target.evaluate(async (e) => {
    await document.fonts.ready;
    const range = document.createRange();
    range.selectNodeContents(e);
    const box = range.getBoundingClientRect();
    return { x: box.x, width: box.width };
  });
}

/** How many lines each element's text is drawn on, as `[text, lines]` sorted by text (`drawnLinesOf`). */
export async function linesOf(texts: Locator): Promise<(readonly [string, number])[]> {
  return (await drawnLinesOf(texts)).map(([text, lines]) => [text, lines.length] as const);
}

/**
 * What a sighted person reads in a map box: each drawn text of it (its name, the line under it, each mark) as
 * `[text, lines]` (`drawnLinesOf`). The box also holds its whole text once for assistive technology, hidden from sight,
 * so its own text would hold a mark that is not drawn: the drawn texts are the children it hides from assistive
 * technology instead.
 */
export const drawnTextsOf = (box: Locator) => drawnLinesOf(box.locator('xpath=./*[@aria-hidden="true"]'));
