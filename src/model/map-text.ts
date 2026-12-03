/**
 * The width of one character of the map's small texts: an edge label, a namespace box's title, and the line
 * under a box's name and its marks. All are set at 12 px in JetBrains Mono (src/app/styles/map.css), whose every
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

/** The width a box's lines wrap at: its width less its 1 px border and 8 px padding each side (src/app/styles/map.css `.map-node`). */
export const NODE_INNER_WIDTH = NODE_WIDTH - 2 * (1 + 8);

/** The dot before the open and vulnerable mark, 8 px with 4 px after it (src/app/styles/map.css, before the mark's first line). */
export const MARK_DOT_WIDTH = 12;
/** The shield before the restricted mark, 9 px with 4 px after it (src/app/styles/map.css, before the mark's first line). */
export const MARK_SHIELD_WIDTH = 13;

/**
 * The lines a small text is drawn on at `width`: the server counts them to size a box, and the box draws them as
 * given, each a line that does not wrap, so the two agree. Left to wrap a text, the browser also breaks after a
 * hyphen, and drew `argocd-applicationset-controller` on three lines where a count at spaces gave two.
 * A line breaks after a space or a hyphen when the next piece does not fit; a hyphen before a digit breaks like any
 * other, where the browser would not break, since these lines are ours. A piece longer than a whole line is cut at
 * the width. A space a line breaks at stays at that line's end, where it is not drawn, so the lines joined are the
 * text. `indent` is taken from the first line only.
 */
export function wrappedLines(text: string, width: number, indent = 0): readonly string[] {
  const full = Math.max(1, Math.floor(width / CHAR_WIDTH));
  const first = Math.max(1, Math.floor((width - indent) / CHAR_WIDTH));
  const lines: string[] = [];
  let line = '';
  const room = () => (lines.length === 0 ? first : full);
  for (let piece of text.split(/(?<=[ -])/).filter(Boolean)) {
    if ((line + piece).trimEnd().length <= room()) {
      line += piece;
      continue;
    }
    if (line) lines.push(line);
    while (piece.trimEnd().length > room()) {
      // Read once: the push makes the next line the first no more, and the cut must be where the line ended.
      const width = room();
      lines.push(piece.slice(0, width));
      piece = piece.slice(width);
    }
    line = piece;
  }
  return line ? [...lines, line] : lines;
}

/**
 * Where a namespace box's title sits in the box: 16 px in, 12 px down, on one line 16 px tall. The one place it
 * is written: the map places the title's node with it (`NamespaceTitle`), the layout makes the box as wide as the
 * title with the same room each side, and the label spots keep the labels off it.
 */
export const NAMESPACE_TITLE = { left: 16, top: 12, lineHeight: 16 } as const;

/** A namespace box's title in its box: its place, from the box's top left corner, and its size, one line of its text. */
export const namespaceTitleBox = (title: string) => ({ x: NAMESPACE_TITLE.left, y: NAMESPACE_TITLE.top, width: textWidth(title), height: NAMESPACE_TITLE.lineHeight }) as const;
