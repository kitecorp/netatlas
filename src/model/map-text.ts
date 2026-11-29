/**
 * The width of one character of the map's small texts: an edge label, a namespace box's title, and the line
 * under a box's name and its marks. All are set at 12 px in JetBrains Mono (globals.css), whose every
 * character is 0.6 em wide, so a text's width follows from the count of its characters.
 */
const CHAR_WIDTH = 7.2;

/**
 * The width of one of the map's small texts. The layout sizes the namespace boxes with it on the server, where
 * no text can be measured, and the label spots use it for the same texts.
 */
export const textWidth = (text: string): number => text.length * CHAR_WIDTH;

/** A workload's or the Internet's box, the prototype's; the layout makes it taller when it shows more lines. */
export const NODE_WIDTH = 176;
export const NODE_HEIGHT = 64;

/** The width a box's lines wrap at: its width less its 1 px border and 8 px padding each side (globals.css `.map-node`). */
export const NODE_INNER_WIDTH = NODE_WIDTH - 2 * (1 + 8);

/** The dot before the open and vulnerable mark, 8 px with 4 px after it (globals.css `.map-node-mark-vulnerable::before`). */
export const MARK_DOT_WIDTH = 12;

/**
 * The lines a small text takes at `width`, as the browser wraps it: a line breaks at a space, and a word
 * longer than a line starts a line of its own and breaks across lines (`overflow-wrap: anywhere`). `indent`
 * is taken from the first line only. The browser may also break after a hyphen, so it never needs more lines
 * than this, at most fewer.
 */
export function wrappedLines(text: string, width: number, indent = 0): number {
  const full = Math.max(1, Math.floor(width / CHAR_WIDTH));
  const first = Math.max(1, Math.floor((width - indent) / CHAR_WIDTH));
  let lines = 0;
  let used = 0;
  const room = () => (lines === 1 ? first : full);
  for (const word of text.split(' ').filter(Boolean)) {
    if (lines > 0 && used + 1 + word.length <= room()) {
      used += 1 + word.length;
      continue;
    }
    lines += 1;
    let rest = word.length;
    while (rest > room()) {
      rest -= room();
      lines += 1;
    }
    used = rest;
  }
  return lines;
}

/**
 * Where a namespace box's title sits in the box: 16 px in, 12 px down, on one line 16 px tall. The one place it
 * is written: the map places the title's node with it (`NamespaceTitle`), the layout makes the box as wide as the
 * title with the same room each side, and the label spots keep the labels off it.
 */
export const NAMESPACE_TITLE = { left: 16, top: 12, lineHeight: 16 } as const;

/** A namespace box's title in its box: its place, from the box's top left corner, and its size, one line of its text. */
export const namespaceTitleBox = (title: string) => ({ x: NAMESPACE_TITLE.left, y: NAMESPACE_TITLE.top, width: textWidth(title), height: NAMESPACE_TITLE.lineHeight }) as const;
