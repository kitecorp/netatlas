export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Each node's box on the whole map: a child's x and y are relative to its parent's box, as React Flow and
 * the layout give them, so its parent's place is added. The nodes come parent first, as toFlow orders them.
 */
export function placedOnMap(nodes: readonly (Rect & { readonly id: string; readonly parent?: string })[]): ReadonlyMap<string, Rect> {
  const placed = new Map<string, Rect>();
  for (const n of nodes) {
    const parent = n.parent === undefined ? undefined : placed.get(n.parent);
    placed.set(n.id, { x: n.x + (parent?.x ?? 0), y: n.y + (parent?.y ?? 0), width: n.width, height: n.height });
  }
  return placed;
}

/** Two rectangles touch when they share more than an edge. */
export const touch = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * A label to place: the points its rectangle may be centred on, in the order tried, and its size. `fallbacks` are the
 * points tried when no candidate keeps every room; the candidates themselves when none are given.
 */
export interface LabelToPlace {
  readonly candidates: readonly Point[];
  readonly fallbacks?: readonly Point[];
  readonly width: number;
  readonly height: number;
}

/**
 * For each label in order: the first candidate whose rectangle, centred on it, touches no box, no `room` rectangle and
 * no label placed before it; failing that, the first fallback that touches no box and no label placed before it, the
 * room given up, since a label on a box hides what the box says while one in the room only crowds it; failing both, the
 * first candidate.
 */
export function labelSpots(labels: readonly LabelToPlace[], boxes: readonly Rect[], room: readonly Rect[] = []): Point[] {
  const placed: Rect[] = [];
  return labels.map(({ candidates, fallbacks = candidates, width, height }) => {
    const rectAt = (p: Point): Rect => ({ x: p.x - width / 2, y: p.y - height / 2, width, height });
    const clearOf = (p: Point, rects: readonly Rect[]) => {
      const r = rectAt(p);
      return !rects.some((b) => touch(r, b));
    };
    const keepsClear = (p: Point) => clearOf(p, boxes) && clearOf(p, placed);
    const spot = candidates.find((p) => keepsClear(p) && clearOf(p, room)) ?? fallbacks.find(keepsClear) ?? candidates[0];
    if (!spot) throw new Error('labelSpots: a label needs at least one candidate');
    // A label left at its first candidate is drawn there too, so it takes its room all the same.
    placed.push(rectAt(spot));
    return spot;
  });
}
