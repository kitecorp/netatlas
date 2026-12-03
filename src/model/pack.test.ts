import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowNode } from './flow';
import type { Rect } from './label-spots';
import { gridBlock, packColumns, packFlow, skyline } from './pack';

// The shapes are read from the functions, so this file names no server module: src/model does not reach into the server.
type Grouped = Parameters<typeof packFlow>[0];
type Loose = Parameters<typeof gridBlock>[0];
type Group = Grouped['groups'][number];
type Placed = Group['nodes'][number];

const frameOf = (name: string): FlowNode => ({ id: `namespace:${name}`, type: 'namespace', label: `namespace ${name}`, sub: '', tone: 'normal' });

/** A namespace no line touches, holding `count` workloads `<name>-01`, `<name>-02` and on, each `height` tall, by label. */
const loose = (name: string, count: number, height = 64): Loose => ({
  frame: frameOf(name),
  boxes: Array.from({ length: count }, (_, i) => {
    const label = `${name}-${String(i + 1).padStart(2, '0')}`;
    return { id: `${name}/Deployment/${label}`, type: 'workload' as const, parent: `namespace:${name}`, label, sub: '1 pod · no policy', tone: 'open' as const, height };
  }),
});

/**
 * One group with lines: the namespace g at (24, 24), `width` by `height`, holding x and y, and the line e1 from x down
 * to y. The two boxes are 30 px tall so that both fit the 100 px frame; the packer reads only the frame's size.
 */
const group = (width: number, height: number): { readonly group: Group; readonly edge: FlowEdge } => {
  const at = (id: string, label: string, y: number): Placed => ({ id, type: 'workload', parent: 'namespace:g', label, sub: '1 pod · 1 policy', tone: 'normal', x: 12, y, width: 176, height: 30 });
  return {
    group: {
      roots: ['namespace:g'],
      nodes: [{ ...frameOf('g'), x: 24, y: 24, width, height }, at('g/Deployment/x', 'x', 16), at('g/Deployment/y', 'y', 66)],
      edgeIds: ['e1'],
    },
    edge: {
      id: 'e1',
      source: 'g/Deployment/x',
      target: 'g/Deployment/y',
      kind: 'networkpolicy',
      label: 'TCP 8080',
      ariaLabel: 'From x to y, TCP 8080, allowed by a NetworkPolicy',
      route: [
        { x: 60, y: 70 },
        { x: 60, y: 90 },
      ],
    },
  };
};

/** A map's parts as the server groups them; `order` is toFlow's: the namespaces by name, each frame before its boxes. */
const grouped = (parts: { readonly groups?: readonly Group[]; readonly loose?: readonly Loose[]; readonly edges?: readonly FlowEdge[] }): Grouped => {
  const groups = parts.groups ?? [], spread = parts.loose ?? [];
  const namespaces = [...groups.map((g) => g.nodes.map((n) => n.id)), ...spread.map((l) => [l.frame.id, ...l.boxes.map((b) => b.id)])].toSorted((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''));
  return {
    edges: parts.edges ?? [],
    counts: { workloads: namespaces.flat().filter((id) => !id.startsWith('namespace:')).length, policies: 0, open: 0 },
    order: namespaces.flat(),
    groups,
    loose: spread,
    lonely: [],
  };
};

/** To the tenth of a pixel: a frame as wide as its title is a multiple of 7.2 px. */
const tenths = (n: number): number => Math.round(n * 10) / 10;

/**
 * Each two rectangles less than 32 px apart, as `[a, b, gap]`: the gap is the larger of the room across and the room
 * down, to the tenth of a pixel, so two rectangles side by side with a shared edge are 0 apart and two that overlap less.
 */
const closerThan32 = (rects: readonly (Rect & { readonly id: string })[]): (readonly [string, string, number])[] =>
  rects.flatMap((a, i) =>
    rects.slice(i + 1).flatMap((b) => {
      const gap = tenths(Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height)));
      return gap < 32 ? [[a.id, b.id, gap] as const] : [];
    }),
  );

/** Whole numbers from a ring of the same seed each run, so a sweep over made-up inputs reads the same inputs each time. */
const seeded = (seed: number) => {
  let state = seed;
  return (low: number, high: number): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return low + Math.floor((state / 2147483648) * (high - low + 1));
  };
};
const rootsOf = (p: Awaited<ReturnType<typeof packFlow>>) => p.nodes.filter((n) => n.parent === undefined).map((n) => [n.id, tenths(n.x), tenths(n.y), tenths(n.width), tenths(n.height)]);
const boxesOf = (p: Awaited<ReturnType<typeof packFlow>>, parent: string) => p.nodes.filter((n) => n.parent === parent).map((n) => [tenths(n.x), tenths(n.y)]);

describe('packColumns', () => {
  it('fits as many 176 px boxes with 32 px between them as the width holds, and never fewer than one', () => {
    expect([1120, 688, 100, 2000].map((w) => packColumns(w))).toStrictEqual([5, 3, 1, 9]);
  });
});

describe('skyline', () => {
  // Three blocks: the second goes beside the first at the top; the third fits under the second rather than under the
  // first, which is taller, so no hole is left beside a tall block.
  // Four blocks: the last would fit level with the third, right of it, but there it would end where the tall second
  // block starts, with no room between them; so it goes under the third, 32 px down.
  it.each([
    {
      blocks: [
        { width: 400, height: 300 },
        { width: 300, height: 100 },
        { width: 300, height: 100 },
      ],
      width: 800,
      packed: {
        places: [
          { x: 0, y: 0 },
          { x: 432, y: 0 },
          { x: 432, y: 132 },
        ],
        width: 732,
        height: 300,
      },
    },
    {
      blocks: [
        { width: 416, height: 124 },
        { width: 208, height: 284 },
        { width: 208, height: 124 },
        { width: 208, height: 124 },
      ],
      width: 700,
      packed: {
        places: [
          { x: 0, y: 0 },
          { x: 448, y: 0 },
          { x: 0, y: 156 },
          { x: 0, y: 312 },
        ],
        width: 656,
        height: 436,
      },
    },
  ])('puts each block at the lowest place it fits, the leftmost of those, 32 px from the blocks around it ($blocks.length blocks into $width)', ({ blocks, width, packed }) => {
    expect(skyline(blocks, width)).toStrictEqual(packed);
  });

  // Made-up lists of 3 to 9 blocks, most a whole number of 208 px columns wide and some not, as a group with lines is.
  it('leaves no two blocks closer than 32 px in 2,000 made-up block lists', () => {
    const next = seeded(7);
    const close = Array.from({ length: 2000 }, (_, list) => {
      const blocks = Array.from({ length: next(3, 9) }, () => ({ width: next(1, 4) * 208 + (next(1, 10) <= 3 ? next(-150, 150) : 0), height: next(1, 8) * 64 + next(0, 40) }));
      const packed = skyline(blocks, [700, 880, 1119, 1368][list % 4] ?? 700);
      const rects = packed.places.map((p, i) => ({ id: String(i), ...p, width: blocks[i]?.width ?? 0, height: blocks[i]?.height ?? 0 }));
      return closerThan32(rects).map(([a, b, gap]) => `list ${list}: blocks ${a} and ${b} ${gap} px apart`);
    }).flat();

    expect(close).toStrictEqual([]);
  });
});

describe('gridBlock', () => {
  it('lays a namespace with no line out in rows of boxes by name, under its title', () => {
    expect(gridBlock(loose('apps', 7), 3)).toStrictEqual({
      width: 624,
      height: 292,
      boxes: [
        [16, 44],
        [224, 44],
        [432, 44],
        [16, 128],
        [224, 128],
        [432, 128],
        [16, 212],
      ],
    });
  });

  // One box and three columns: the frame takes one column, and is as wide as its title with 16 px each side.
  it('makes a namespace with one box as wide as its title', () => {
    const block = gridBlock(loose('local-path-storage', 1), 3);

    expect(block.width).toBeCloseTo(233.6);
    expect([block.height, block.boxes]).toStrictEqual([124, [[16, 44]]]);
  });
});

describe('packFlow', () => {
  // Two namespaces with three boxes each pack lowest in two columns, beside each other; the group with a line goes in the
  // room left on their right, and its line moves with it.
  it('packs namespaces with no line in rows beside a group with lines, and moves the group whole', () => {
    const { group: g, edge } = group(200, 100);
    const p = packFlow(grouped({ groups: [g], loose: [loose('a', 3), loose('b', 3)], edges: [edge] }), 1120);

    expect({
      roots: rootsOf(p),
      a: boxesOf(p, 'namespace:a'),
      g: boxesOf(p, 'namespace:g'),
      route: p.edges.find((e) => e.id === 'e1')?.route,
      width: tenths(p.width),
      height: tenths(p.height),
      routes: p.routes,
    }).toStrictEqual({
      roots: [
        ['namespace:a', 24, 24, 416, 208],
        ['namespace:b', 472, 24, 416, 208],
        ['namespace:g', 920, 24, 200, 100],
      ],
      a: [
        [16, 44],
        [224, 44],
        [16, 128],
      ],
      // A group's boxes stay where they were in their frame.
      g: [
        [12, 16],
        [12, 66],
      ],
      route: [
        { x: 956, y: 70 },
        { x: 956, y: 90 },
      ],
      width: 1144,
      height: 256,
      routes: {},
    });
  });

  // A box narrower than one column still packs the group at its own size.
  it('packs a group wider than the width it is given at its own size', () => {
    const { group: g, edge } = group(500, 400);
    const p = packFlow(grouped({ groups: [g], edges: [edge] }), 294);

    expect([rootsOf(p), tenths(p.width), tenths(p.height)]).toStrictEqual([[['namespace:g', 24, 24, 500, 400]], 548, 448]);
  });

  // The kind of cluster with no line at all: six namespaces and 32 workloads, which as one row of frames laid out
  // thousands of pixels wide. Packed for a 712 px wide map, the namespaces stack in two columns.
  it('packs six namespaces with no line, 32 workloads, into two columns with 32 px or more between every two frames', () => {
    const p = packFlow(
      grouped({ loose: [loose('apps', 12), loose('istio-system', 1), loose('kube-system', 7), loose('kubescape', 2), loose('local-path-storage', 1), loose('monitoring', 9)] }),
      712,
    );

    expect({
      frames: rootsOf(p),
      width: tenths(p.width),
      height: tenths(p.height),
      close: closerThan32(p.nodes.filter((n) => n.type === 'namespace')),
    }).toStrictEqual({
      frames: [
        ['namespace:apps', 24, 24, 416, 544],
        ['namespace:istio-system', 472, 1080, 208, 124],
        ['namespace:kube-system', 472, 180, 208, 628],
        ['namespace:kubescape', 472, 840, 208, 208],
        ['namespace:local-path-storage', 472, 24, 233.6, 124],
        ['namespace:monitoring', 24, 600, 416, 460],
      ],
      width: 729.6,
      height: 1228,
      close: [],
    });
  });

  // A frame of one column placed after another one-column frame ends 448 px from the left, where a two-column frame
  // with its gap ends too: packed level with the frame right of it, the two would share an edge.
  it('leaves 32 px between the frames of four namespaces with no line, holding 1, 6, 4 and 1 workloads, at 712 px', () => {
    const p = packFlow(grouped({ loose: [loose('n1', 1), loose('n2', 6), loose('n3', 4), loose('n4', 1)] }), 712);

    expect(closerThan32(p.nodes.filter((n) => n.type === 'namespace'))).toStrictEqual([]);
  });

  // Made-up clusters of 3 to 9 namespaces with no line, 1 to 12 workloads each, at map widths a window can give.
  it('leaves no two frames closer than 32 px in 500 made-up clusters with no line', () => {
    const next = seeded(11);
    const close = Array.from({ length: 500 }, (_, cluster) => {
      const namespaces = Array.from({ length: next(3, 9) }, (_, i) => loose(`n${i + 1}`, next(1, 12)));
      const p = packFlow(grouped({ loose: namespaces }), [712, 880, 1119, 1368, 1632, 1872][cluster % 6] ?? 712);
      return closerThan32(p.nodes.filter((n) => n.type === 'namespace')).map(([a, b, gap]) => `cluster ${cluster}: ${a} and ${b} ${gap} px apart`);
    }).flat();

    expect(close).toStrictEqual([]);
  });
});
