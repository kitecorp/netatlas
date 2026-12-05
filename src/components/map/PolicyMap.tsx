'use client';

import { MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type EdgeTypes, type Node, type NodeTypes } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { updateChoices } from '@/components/frame/choices-cookie';
import { useTheme } from '@/components/frame/ThemeRoot';
import { TRAFFIC_LOOK } from '@/components/traffic/look';
import { useClearChoice } from '@/components/traffic/TrafficChoice';
import type { FlowEdge } from '@/model/flow';
import { flowColourMode } from '@/model/layout-choices';
import { alikeColumns } from '@/model/alike-columns';
import { moveIntoSight } from '@/model/keep-in-sight';
import type { Point, Rect } from '@/model/label-spots';
import { canvasHeight, type Fit, fittedHeightCss, MIN_ZOOM, packWidth, READABLE, startZoom } from '@/model/map-height';
import { namespaceTitleBox } from '@/model/map-text';
import { NO_NAMESPACE } from '@/model/map-view';
import type { ObservedMark } from '@/model/observed';
import type { Tie } from '@/model/traffic-focus';
import { type GroupedFlow, MAP_PADDING, packFlow, type PositionedFlow } from '@/model/pack';
import { edgeLabelBoxes } from './edge-labels';
import { MapBar } from './MapBar';
import { MapEdge, type MapFlowEdge } from './MapEdge';
import { NamespaceGroup, NamespaceTitle, type NamespaceFlowNode, type NamespaceTitleFlowNode } from './NamespaceGroup';
import { useRoom } from './room';
import { coveredFrom, useDrawer } from './Drawer';
import { RowsOutline, type RowsFlowNode } from './RowsOutline';
import { EDGE_KINDS, HANDLE_OFFSET, WorkloadNode, type WorkloadFlowNode } from './WorkloadNode';

// The Internet and the traffic view's extra nodes (callers outside the mesh, workloads not running now) share one look.
const nodeTypes: NodeTypes = { workload: WorkloadNode, outside: WorkloadNode, namespace: NamespaceGroup, namespaceTitle: NamespaceTitle, rows: RowsOutline };
// Every edge, of either kind of policy or of traffic, is drawn by one component, which puts its label where the placement put it.
const edgeTypes: EdgeTypes = { map: MapEdge };

// Each arrowhead's colour is the token map.css strokes its line with, so the browser paints both in the theme's
// colour, also in the HTML the server sends. React Flow names an arrowhead after its colour's text, so one token gives
// one arrowhead, the same in both themes.
const COLOURS = { networkpolicy: 'var(--link)', cilium: 'var(--cilium)', istio: 'var(--warn-line)', 'ways-in': 'var(--way-in-line)' } as const;
/** The muted text colour, which a line netatlas cannot tell takes whatever its kind. */
const CANNOT_TELL_COLOUR = 'var(--muted)';
const OBSERVED_COLOURS: Readonly<Record<ObservedMark, string>> = { allowed: 'var(--ok)', uncovered: 'var(--open)', refused: 'var(--refused)', 'not-evaluated': 'var(--outside-line)' };

/**
 * The drawing order, set by hand (`zIndexMode="manual"`): namespace boxes, then the outlines of the Traffic map's
 * rows of alike workloads, then the workload boxes, then edge lines and labels, then the namespace boxes' titles. The lines of both maps follow the routes the layout
 * gives them, around the boxes. A line the layout gave no route is drawn as a curve between its two boxes, over
 * any box between them, so it is seen passing that box: drawn under, it would seem to end at a box it does not
 * reach. Each label sits on its own line, and its place keeps it clear of the boxes, the titles, the namespace
 * boxes' borders and the other labels (`edgeLabelBoxes`). A title is drawn above the lines on its box's
 * background, so a line that enters a box from above passes behind the title instead of striking its text through.
 */
const LAYER = { namespace: 0, rows: 1, box: 2, edge: 3, title: 4 } as const;

/**
 * The handles WorkloadNode and RowsOutline draw, given with the node, so the server can draw the edges before the
 * browser measures them: calls arrive at the top edge and leave from the bottom edge.
 */
const boxHandles = (width: number, height: number) =>
  EDGE_KINDS.flatMap((k) => [
    { id: `target-${k}`, type: 'target' as const, position: Position.Top, x: width / 2 + HANDLE_OFFSET[k], y: 0 },
    { id: `source-${k}`, type: 'source' as const, position: Position.Bottom, x: width / 2 + HANDLE_OFFSET[k], y: height },
  ]);

/** The id of a namespace box's title node; it starts with neither a workload id nor `namespace:`, so it is never taken for either. */
const titleId = (namespaceId: string): string => `title:${namespaceId}`;

const MAX_ZOOM = 2;

/**
 * A box's name is 12 px at 100%, so at READABLE it is 11 px; but the browser places a scaled box in single-precision
 * pixels, and at exactly READABLE a name can measure a hair under 11 px. The floor is drawn this much above it.
 */
const READABLE_SLACK = 1e-4;

/** What the map moves by while a box has the focus, for each arrow: the arrow shows more of the map on its side. */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
/** A wheel's lines in pixels, as React Flow counts them for a browser that scrolls by lines. */
const LINE_PIXELS = 20;

/**
 * A policy edge's look is its kind's, in the stylesheet, and a call Kubescape saw has its mark's there; a traffic
 * edge's is its mark's, or `seen` without one. A policy edge netatlas cannot tell keeps its kind's pattern, thinner and
 * muted, so it never reads as a sure line of that kind; a line from the Internet to what a way in reaches does the same.
 */
function edgeLook(e: FlowEdge): Pick<Edge, 'className' | 'markerEnd' | 'style' | 'labelStyle'> {
  if (e.kind === 'observed') return { className: `map-edge map-edge-observed map-edge-observed-${e.mark}`, markerEnd: { type: MarkerType.ArrowClosed, color: OBSERVED_COLOURS[e.mark] } };
  if (e.kind !== 'traffic') {
    const unsure = !!e.cannotTell;
    return {
      className: `map-edge map-edge-${e.kind}${unsure ? ' map-edge-cannot-tell' : ''}`,
      markerEnd: { type: MarkerType.ArrowClosed, color: unsure ? CANNOT_TELL_COLOUR : COLOURS[e.kind] },
    };
  }
  const look = TRAFFIC_LOOK[e.mark ?? 'seen'];
  return {
    className: 'map-edge map-edge-traffic',
    markerEnd: { type: MarkerType.ArrowClosed, color: look.line },
    style: { stroke: look.line, ...(look.dash ? { strokeDasharray: look.dash } : {}) },
    labelStyle: { fill: look.text },
  };
}

/** The middle of a label's placed rectangle, where `MapEdge` centres it, as React Flow centres a label's background on its point. */
const labelAt = (box: Rect | undefined): { labelAt?: Point } => (box ? { labelAt: { x: box.x + box.width / 2, y: box.y + box.height / 2 } } : {});

/** The rectangle the map's boxes cover: a namespace box holds its workloads, so the boxes without a parent are enough. */
function boundsOf(flow: PositionedFlow): Rect {
  const roots = flow.nodes.filter((n) => n.parent === undefined);
  if (!roots.length) return { x: 0, y: 0, width: flow.width, height: flow.height };
  const left = Math.min(...roots.map((n) => n.x)), top = Math.min(...roots.map((n) => n.y));
  return { x: left, y: top, width: Math.max(...roots.map((n) => n.x + n.width)) - left, height: Math.max(...roots.map((n) => n.y + n.height)) - top };
}

interface Measured {
  readonly width: number | undefined;
  readonly shown: boolean;
}

/**
 * The width of the element's content, kept current, and whether it is shown. The width is undefined until the browser
 * has measured the element shown (on the server, and on a page opened in the Grid). A hidden element keeps the width it
 * was last shown at: the Map hidden behind the Grid stays packed as it was, so the zoom and place the person gave it
 * still fit it when it is shown again.
 */
function useShownWidth(ref: RefObject<HTMLElement | null>): Measured {
  const [measured, setMeasured] = useState<Measured>({ width: undefined, shown: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      // The same state back when nothing changed, so a size the map already has draws nothing again.
      setMeasured((m) => {
        if (width > 0) return m.shown && m.width === width ? m : { width, shown: true };
        return m.shown ? { width: m.width, shown: false } : m;
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return measured;
}

interface StartViewProps {
  readonly moved: RefObject<boolean>;
  readonly fit: Fit;
  readonly full: boolean;
  /**
   * The canvas's width as the browser measures it, fractions included, as `100cqw` gives it to the canvas's height;
   * undefined while the map is hidden, so a map the person has not moved is placed at its start again once it is shown.
   * That placement is what moves a box chosen in the Grid out from under the drawer for such a map: nothing else asks
   * for that move on the show, so the width must not be passed while the map is hidden.
   */
  readonly boxWidth: number | undefined;
  readonly bounds: Rect;
  /** Told after each placement, which takes the place of any move made before it. */
  readonly onPlaced: () => void;
}

/**
 * Puts the map at its starting place whenever the canvas changes size (the window is resized, the page's parts fold) or
 * the map changes, until the person moves it: the map at its starting zoom, centred across the canvas where it is
 * narrower, from its left edge where it is wider, and from its top. On the page the canvas's height follows the zoom in
 * CSS and React Flow measures it a frame later, in whole pixels; the map waits for that height, to within the pixel the
 * CSS height's fraction rounds to, or it would be centred in the height React Flow measured last for a frame on every
 * change of width.
 */
function StartView({ moved, fit, full, boxWidth, bounds, onPlaced }: StartViewProps) {
  const { setViewport } = useReactFlow();
  const width = useStore((s) => s.width), height = useStore((s) => s.height);
  const { x: left, y: top, width: mapWidth, height: mapHeight } = bounds;
  useEffect(() => {
    if (boxWidth === undefined || width <= 0 || moved.current) return;
    const zoom = startZoom(fit, boxWidth, mapWidth, full ? { boxHeight: height, mapHeight } : undefined);
    if (!full && Math.abs(height - canvasHeight(zoom, mapHeight)) > 1) return;
    void setViewport({
      x: MAP_PADDING + Math.max(0, (boxWidth - 2 * MAP_PADDING - mapWidth * zoom) / 2) - left * zoom,
      y: MAP_PADDING + Math.max(0, (height - 2 * MAP_PADDING - mapHeight * zoom) / 2) - top * zoom,
      zoom: fit === 'readable' && zoom === READABLE ? zoom + READABLE_SLACK : zoom,
    }).then(onPlaced);
  }, [moved, fit, full, boxWidth, width, height, left, top, mapWidth, mapHeight, setViewport, onPlaced]);
  return null;
}

/** The box link an event came from, if it came from one: every workload's box and the Internet's is a link on both maps. */
const boxLinkOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>('.react-flow__node a[href]') : null);

/**
 * The ways the map moves besides a drag and a pinch. On the page a sideways wheel moves it, and an upright wheel is left
 * to scroll the page; in full screen React Flow's own scroll pan moves it both ways. While a box has the focus the arrow
 * keys move it. A box the keyboard reaches is brought into sight by moving the map: the browser would scroll the boxes
 * that clip the map instead, which shifts the whole drawing under the bar and the canvas's edges. While the drawer is
 * open, the sight ends at its left edge: the chosen box, and a box the keyboard reaches, come out from under it. A box
 * the pointer presses is in sight already, and moving it between the press and the release would lose the click, so
 * only the scroll the browser gave its clipping boxes is undone.
 */
function MapMoves({ onMoved, full, selected, placed }: { readonly onMoved: () => void; readonly full: boolean; readonly selected: string | undefined; readonly placed: number }) {
  const domNode = useStore((s) => s.domNode);
  const { getViewport, setViewport } = useReactFlow();
  const drawerOpen = useDrawer()?.isOpen ?? false;
  const panBy = useCallback(
    (dx: number, dy: number) => {
      onMoved();
      const v = getViewport();
      void setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom });
    },
    [onMoved, getViewport, setViewport],
  );
  // The drawer opens before the chosen workload comes with the page, so the box moves when either changes, and again
  // each time the map is put where the box may be under the drawer (`placed` counts them): after each placement of the
  // start view, for a page opened with a workload chosen, and when the Map is shown again after the Grid, where a
  // workload may have been chosen while the map was hidden.
  useEffect(() => {
    if (!domNode || !drawerOpen || selected === undefined) return;
    const frame = requestAnimationFrame(() => {
      const node = [...domNode.querySelectorAll<HTMLElement>('.react-flow__node')].find((n) => n.dataset['id'] === selected);
      const left = coveredFrom();
      if (!node || left === undefined) return;
      const move = moveIntoSight(node.getBoundingClientRect(), domNode.getBoundingClientRect(), left);
      if (move) panBy(move.dx, move.dy);
    });
    return () => cancelAnimationFrame(frame);
  }, [domNode, drawerOpen, selected, panBy, placed]);
  useEffect(() => {
    if (!domNode) return;
    const onWheel = (event: WheelEvent) => {
      if (full || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PIXELS : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? domNode.clientWidth : 1;
      panBy(-event.deltaX * unit, 0);
    };
    const onKey = (event: KeyboardEvent) => {
      const step = ARROWS[event.key];
      if (!step || event.altKey || event.ctrlKey || event.metaKey || !boxLinkOf(event.target)) return;
      event.preventDefault();
      panBy(...step);
    };
    // The browser scrolls the clipping boxes to the focused link after the focus event, so the map is moved a frame later.
    let frame = 0;
    const onFocus = (event: FocusEvent) => {
      const link = boxLinkOf(event.target);
      if (!link) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const last = domNode.closest('.map-box') ?? domNode;
        for (let e = link.parentElement; e; e = e.parentElement) {
          e.scrollTop = 0;
          e.scrollLeft = 0;
          if (e === last) break;
        }
        // A box the pointer pressed is in sight already: moved between the press and the release, it loses the click.
        if (!link.matches(':focus-visible')) return;
        const box = (link.closest('.react-flow__node') ?? link).getBoundingClientRect();
        const move = moveIntoSight(box, domNode.getBoundingClientRect(), coveredFrom());
        if (!move) return;
        panBy(move.dx, move.dy);
        // On the page the canvas can reach past the window; the window follows the box it moved.
        const above = box.top + move.dy, below = box.bottom + move.dy - window.innerHeight;
        if (above < 0 || below > 0) window.scrollBy(0, above < 0 ? above : below);
      });
    };
    domNode.addEventListener('wheel', onWheel, { passive: false });
    domNode.addEventListener('keydown', onKey);
    domNode.addEventListener('focusin', onFocus);
    return () => {
      cancelAnimationFrame(frame);
      domNode.removeEventListener('wheel', onWheel);
      domNode.removeEventListener('keydown', onKey);
      domNode.removeEventListener('focusin', onFocus);
    };
  }, [domNode, full, panBy]);
  return null;
}

/** A box on the minimap as on the map: frames as frames, an open or a restricted workload in its colour, and no titles or row outlines. */
function minimapClass(n: Node): string {
  if (n.type === 'namespace') return 'map-minimap-frame';
  if (n.type === 'namespaceTitle') return 'map-minimap-title';
  if (n.type === 'rows') return 'map-minimap-rows';
  return n.data['tone'] === 'open' ? 'map-minimap-open' : n.data['tone'] === 'restricted' ? 'map-minimap-restricted' : 'map-minimap-box';
}

/**
 * React Flow's minimap over the canvas's lower right corner, shown only while `Minimap` is pressed: shown from the
 * start it covered boxes. A press on it moves the view there, and a drag on it moves the view along. Its holder is
 * always there, so the button's `aria-controls` always names an element.
 */
function MinimapPart({ id, open, onMoved }: { readonly id: string; readonly open: boolean; readonly onMoved: () => void }) {
  const { setCenter, getZoom } = useReactFlow();
  return (
    <div id={id} className="map-minimap" onPointerDown={onMoved}>
      {open ? <MiniMap pannable nodeClassName={minimapClass} onClick={(_, at) => void setCenter(at.x, at.y, { zoom: getZoom() })} /> : null}
    </div>
  );
}

export interface PolicyMapProps {
  /** The map's name for assistive technology: `Policy map of atlas-b`. */
  readonly name: string;
  readonly flow: PositionedFlow;
  /**
   * The map split into what packing moves, when the map is packed (the Policy map): the browser packs it again for the
   * canvas's own width when that is not `packedFor`, the width the server packed `flow` for.
   */
  readonly grouped?: GroupedFlow;
  readonly packedFor?: number;
  /**
   * The width the server laid the rows of alike workloads out for, when the map has them (the Traffic map), which only
   * the server lays out: for a width whose rows hold another number of boxes the browser asks it for the map again.
   */
  readonly rowsFor?: number;
  /** What a member of a row of alike workloads adds to its box's spoken name, by the member's id. */
  readonly alike?: Readonly<Record<string, string>>;
  readonly fit: Fit;
  /** Each node's link, a workload's or the Internet's, which opens the drawer on it. */
  readonly hrefs: Readonly<Record<string, string>>;
  readonly selected?: string;
  readonly highlighted: readonly string[];
  /** Whether a box's link opens the drawer on it: the Traffic map's drawer holds What stands out, which no box opens. */
  readonly opensDrawer?: boolean;
  /** The workload chosen on the Traffic map, the boxes its kept lines reach and how, and the boxes it has no call with. */
  readonly choice?: { readonly chosen: string; readonly ties: Readonly<Record<string, Tie>>; readonly faded: readonly string[] };
}

/**
 * The map, or with no namespace drawn a sentence that says how to show one, above what is still drawn: the
 * Internet node of a cluster with a traffic source, which opens the short list. A map with nothing at all to
 * draw draws no box. The drawn map is a component of its own, so it measures its box afresh whenever it
 * appears again.
 */
export function PolicyMap(props: PolicyMapProps) {
  const noNamespace = !props.flow.nodes.some((n) => n.type === 'namespace');
  return (
    <>
      {noNamespace ? <p className="empty">{NO_NAMESPACE}</p> : null}
      {props.flow.nodes.length ? <DrawnMap {...props} /> : null}
    </>
  );
}

/**
 * The map, drawn by React Flow from nodes the server already positioned. Every node and handle has its size and place,
 * so React Flow renders the whole map, edges included, on the server too. In the browser the map starts at its starting
 * zoom (`startZoom`), and on the page the canvas is as tall as the map is drawn then; the person can zoom with the bar's
 * buttons, or with a pinch or Ctrl and the wheel, and move it by dragging or with a sideways wheel, while an upright
 * wheel still scrolls the page. Nothing is dragged, connected or selected.
 */
function DrawnMap({ name, flow, grouped, packedFor, rowsFor, alike, fit, hrefs, selected, highlighted, opensDrawer = true, choice }: PolicyMapProps) {
  // In full screen the map fills the room: it is packed and fitted to the room, and the wheel moves it.
  const { full } = useRoom();
  // React Flow's own controls and minimap follow the theme; a change of theme draws them again with no reload.
  const { theme } = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const { width: boxWidth, shown } = useShownWidth(box);
  // Held in the page alone: the Grid only hides the map, so the zoom and place the person gave it outlast a look at the
  // Grid, as long as the map's box keeps its width. A resized window, a folded menu or Full screen packs the map again
  // and starts it at its start view, Map or Grid shown, and so does a reload, where every name is readable.
  const moved = useRef(false);
  const [minimap, setMinimap] = useState(false);
  const minimapId = useId();
  const zoomInId = useId();
  // The server packed the map for the width the browser wrote last; the browser packs it again only for another width,
  // and the same width gives the same map, so a page seen at this width before is drawn once.
  const widthFor = boxWidth === undefined ? undefined : packWidth(boxWidth, full);
  const packFor = grouped ? widthFor : undefined;
  const drawn = useMemo(() => (grouped && packFor !== undefined && packFor !== packedFor ? packFlow(grouped, packFor) : flow), [grouped, packFor, packedFor, flow]);
  // A new packing moves every box, so the place the person moved the map to is gone and the map starts again. A layout
  // effect, so the start view's own effect, run after it, already sees the map as not moved.
  useLayoutEffect(() => {
    moved.current = false;
  }, [packFor]);
  // The next page's server packs the Policy map for this width, and puts as many alike workloads in a row of the Traffic
  // map as it shows. Full screen's width is the room's, not the page's. A hidden map's width is the one it was last
  // shown at, which a full screen left while the Grid is shown no longer matches.
  // Rows of another length would be laid out again by the next live refresh, which moves boxes under a person in the
  // middle of reading; so the map asks for that render at once, right after the width it is laid out for is written.
  // Only a change in the boxes a row holds asks, so a window's edge dragged across asks once per change, not per pixel.
  // Once per length: a browser that refuses the cookie gets the same rows back, and must not ask again.
  const router = useRouter();
  const refreshedFor = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (widthFor === undefined || full || !shown) return;
    updateChoices((c) => (c.mapWidth === widthFor ? c : { ...c, mapWidth: widthFor }));
    if (grouped || rowsFor === undefined) return;
    const columns = alikeColumns(widthFor);
    if (columns === alikeColumns(rowsFor) || refreshedFor.current === columns) return;
    refreshedFor.current = columns;
    router.refresh();
  }, [widthFor, full, shown, grouped, rowsFor, router]);
  const bounds = boundsOf(drawn);
  const matches = new Set(highlighted);
  const faded = new Set(choice?.faded);
  const clearChoice = useClearChoice();
  const nodes: (WorkloadFlowNode | NamespaceFlowNode | NamespaceTitleFlowNode | RowsFlowNode)[] = drawn.nodes.map((n) => {
    // The size is known, so React Flow counts each node measured from the start: a fit asked for after
    // the page renders again then runs at once, rather than waiting for a measurement that never comes.
    const size = { width: n.width, height: n.height };
    const place = { id: n.id, position: { x: n.x, y: n.y }, ...size, measured: size, ...(n.parent ? { parentId: n.parent } : {}) };
    if (n.type === 'namespace') return { ...place, type: 'namespace', data: {}, zIndex: LAYER.namespace };
    const href = hrefs[n.id];
    return {
      ...place,
      type: n.type,
      zIndex: LAYER.box,
      // React Flow lets pointer events through only to nodes it can select or drag; these hold a link.
      style: { pointerEvents: 'all' },
      handles: boxHandles(n.width, n.height),
      data: {
        label: n.label,
        sub: n.sub,
        tone: n.tone,
        marks: n.marks ?? [],
        ...(href ? { href } : {}),
        // The chosen workload is marked as the Policy map's chosen box is, and named the current one.
        selected: n.id === (selected ?? choice?.chosen),
        highlighted: matches.has(n.id),
        opensDrawer,
        faded: faded.has(n.id),
        ...(alike?.[n.id] ? { alike: alike[n.id] } : {}),
        ...(choice?.ties[n.id] ? { tie: choice.ties[n.id] } : {}),
      },
    };
  });
  // Each block of alike workloads after every box, inside its members' namespace box, as its place is relative to it.
  const parentOf = new Map(drawn.nodes.map((n) => [n.id, n.parent]));
  for (const b of drawn.blocks ?? []) {
    const parent = parentOf.get(b.members[0] ?? '');
    const size = { width: b.width, height: b.height };
    nodes.push({
      id: b.id,
      type: 'rows',
      position: { x: b.x, y: b.y },
      ...size,
      measured: size,
      ...(parent ? { parentId: parent } : {}),
      handles: boxHandles(b.width, b.height),
      domAttributes: { 'aria-hidden': true },
      data: {},
      zIndex: LAYER.rows,
    });
  }
  // Each title after every box, since React Flow needs a parent before its children. Its place and size in the
  // box are the ones the label spots keep the labels off.
  for (const n of drawn.nodes) {
    if (n.type !== 'namespace') continue;
    const t = namespaceTitleBox(n.label), size = { width: t.width, height: t.height };
    nodes.push({ id: titleId(n.id), type: 'namespaceTitle', parentId: n.id, position: { x: t.x, y: t.y }, ...size, measured: size, data: { label: n.label }, zIndex: LAYER.title });
  }
  // The placement tries every spot of every label against every box, and depends on the drawn map alone, so a render
  // that keeps the map (the minimap's button, a width the packing already has) does not work it out again. Each poll
  // brings a new map, so it is worked out again then: a key for "the same map" would have to name everything the
  // placement reads, and would go stale the day the placement reads one thing more.
  const labels = useMemo(() => edgeLabelBoxes(drawn), [drawn]);
  const edges: MapFlowEdge[] = drawn.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: `source-${e.kind}`,
    targetHandle: `target-${e.kind}`,
    label: e.label,
    ariaLabel: e.ariaLabel,
    ...edgeLook(e),
    type: 'map',
    data: { ...labelAt(labels.get(e.id)), ...(e.route ? { route: e.route } : {}), ...(e.title ? { title: e.title } : {}) },
    zIndex: LAYER.edge,
  }));
  const onMoved = useCallback(() => {
    moved.current = true;
  }, []);
  const [placed, setPlaced] = useState(0);
  const onPlaced = useCallback(() => setPlaced((n) => n + 1), []);
  // A map the person moved is shown again where they left it, with no placement of the start view after which the
  // chosen box comes out from under the drawer, so that move is asked for here, but only when another workload was
  // chosen or the drawer opened or closed while the map was hidden: a box the person moved under the drawer themselves
  // stays where they left it. A map not moved is placed at its start when shown, and asking here too could move it
  // before that placement, which would then never come.
  const drawerOpen = useDrawer()?.isOpen ?? false;
  const hiddenWith = useRef<{ readonly selected: string | undefined; readonly drawerOpen: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!shown) {
      // What the drawer showed as the map was hidden; later changes while it stays hidden keep this.
      hiddenWith.current ??= { selected, drawerOpen };
      return;
    }
    const before = hiddenWith.current;
    hiddenWith.current = undefined;
    if (before && moved.current && (before.selected !== selected || before.drawerOpen !== drawerOpen)) onPlaced();
  }, [shown, selected, drawerOpen, onPlaced]);
  return (
    <div className="map-box" ref={box}>
      {/* Every box is a link, so the map can hold hundreds of Tab stops; this one passes them all, to the bar under the
          map. It moves the focus itself, since a fragment moves only the point the next Tab starts from. */}
      <a
        className="map-skip"
        href={`#${zoomInId}`}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById(zoomInId)?.focus();
        }}
      >
        Skip the map
      </a>
      {/* The bar under the canvas reaches the map through this provider. It starts with the nodes, as React Flow's own
          does, so the server draws them too. */}
      <ReactFlowProvider initialNodes={nodes} initialEdges={edges} initialMinZoom={MIN_ZOOM} initialMaxZoom={MAX_ZOOM} zIndexMode="manual">
        {/* On the page the server writes the canvas's height (fittedHeightCss); in full screen the room gives it. */}
        <div className="map-canvas" style={full ? undefined : { height: fittedHeightCss(fit, bounds) }}>
          <ReactFlow
            aria-label={name}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            zIndexMode="manual"
            defaultViewport={{ x: 0, y: 0, zoom: 1 }}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            colorMode={flowColourMode(theme)}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnDrag
            panOnScroll={full}
            panOnScrollSpeed={1}
            zoomOnScroll={false}
            zoomOnPinch
            zoomOnDoubleClick={false}
            preventScrolling={full}
            // The credit is a link in the bar under the canvas, where it covers no box.
            proOptions={{ hideAttribution: true }}
            // Only the person's own moves carry an event; a fit or a button's zoom carries none.
            onMove={(event) => {
              if (event) moved.current = true;
            }}
            // A press on the ground shows every call again; a drag there moves the map and is no press.
            {...(choice ? { onPaneClick: () => clearChoice(choice.chosen) } : {})}
          >
            {/* No width while hidden: for a map nobody moved, the start placement on the show is the only thing that
                moves a box chosen in the Grid out from under the drawer. */}
            <StartView moved={moved} fit={fit} full={full} boxWidth={shown ? boxWidth : undefined} bounds={bounds} onPlaced={onPlaced} />
            <MapMoves onMoved={onMoved} full={full} selected={selected} placed={placed} />
            <MinimapPart id={minimapId} open={minimap} onMoved={onMoved} />
          </ReactFlow>
        </div>
        <MapBar zoomInId={zoomInId} minimap={minimap} minimapId={minimapId} onMinimap={() => setMinimap((open) => !open)} onMoved={onMoved} />
      </ReactFlowProvider>
    </div>
  );
}
