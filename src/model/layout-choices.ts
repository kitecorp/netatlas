/**
 * The layout cookie: what a person folded, opened or picked on the page, kept so the server renders the next page
 * the same way at its first paint. Its value is a URLSearchParams string, written to the cookie as it is: the keys
 * and the values netatlas writes are plain words, and a cluster name is a DNS label, so nothing in it needs quoting.
 */
export const COOKIE = 'netatlas-layout',
  COOKIE_MAX = 1024,
  DEFAULT_MAP_WIDTH = 1119; // the Map's width at 1440 × 900, menu open

export type Fold = 'expanded' | 'collapsed';
export type Theme = 'dark' | 'white';
export type MapView = 'map' | 'grid';
export type GroupState = 'open' | 'folded';
export type PanelGroupId = 'ways-in' | 'may-call-it' | 'it-may-call' | 'no-port' | 'selected-by' | 'findings' | 'waypoint' | 'mesh-egress' | 'kubescape-saw';

export interface LayoutChoices {
  /** Absent until the person folds or opens the menu: until then the frame decides from the window's width. */
  readonly menu?: Fold;
  /** Absent until the person picks one: the app then opens in Dark. */
  readonly theme?: Theme;
  readonly legend: Fold;
  /** The legend in full screen, which starts folded so the map keeps the room. */
  readonly legendFull: Fold;
  /** The view of each cluster's map, oldest choice first: the oldest is the first dropped when the cookie is full. */
  readonly views: Readonly<Record<string, MapView>>;
  readonly groups: Readonly<Partial<Record<PanelGroupId, GroupState>>>;
  /** The width the map was last packed for, so the server packs the next page for the same room. */
  readonly mapWidth?: number;
  /** Keys a later version wrote, kept as they came so going back and forth between versions loses nothing. */
  readonly rest: readonly (readonly [string, string])[];
}

export const DEFAULT_CHOICES: LayoutChoices = { legend: 'expanded', legendFull: 'collapsed', views: {}, groups: {}, rest: [] };

/** The groups in the order the drawer shows them, which is also the order they are written in. */
const PANEL_GROUPS: readonly PanelGroupId[] = ['ways-in', 'may-call-it', 'it-may-call', 'no-port', 'selected-by', 'findings', 'waypoint', 'mesh-egress', 'kubescape-saw'];
const FOLDS: readonly string[] = ['expanded', 'collapsed'] satisfies Fold[];
const THEMES: readonly string[] = ['dark', 'white'] satisfies Theme[];
const MAP_VIEWS: readonly string[] = ['map', 'grid'] satisfies MapView[];
const GROUP_STATES: readonly string[] = ['open', 'folded'] satisfies GroupState[];
const MAP_WIDTH_MIN = 200;
const MAP_WIDTH_MAX = 10000;
const GROUP = 'group.';
const VIEW = 'view.';
// A year: a layout choice is a preference, not a session.
const MAX_AGE_SECONDS = 31536000;

const isFold = (value: string): value is Fold => FOLDS.includes(value);
const isMapView = (value: string): value is MapView => MAP_VIEWS.includes(value);
const isGroupState = (value: string): value is GroupState => GROUP_STATES.includes(value);
const isPanelGroup = (value: string): value is PanelGroupId => (PANEL_GROUPS as readonly string[]).includes(value);

/** Whether a value names a theme. It takes `null` and `undefined` because a form's missing field reads as one of them. */
export function isTheme(value: string | null | undefined): value is Theme {
  return typeof value === 'string' && THEMES.includes(value);
}

/** A whole number of pixels in the range a window can give, written without a sign, a point or leading zeros. */
function mapWidthOf(value: string): number | undefined {
  if (!/^[1-9]\d{0,4}$/.test(value)) return undefined;
  const width = Number(value);
  return width >= MAP_WIDTH_MIN && width <= MAP_WIDTH_MAX ? width : undefined;
}

/**
 * The choices a cookie holds. A value it cannot read drops its key, so a cookie from a later version or a broken one
 * still gives the defaults for that key and the rest of the choices; a group a later version adds is an unknown key
 * and is kept. A cookie over the limit was not written by netatlas and gives the defaults.
 */
export function parseChoices(raw: string | undefined): LayoutChoices {
  if (raw === undefined || raw === '' || raw.length > COOKIE_MAX) return DEFAULT_CHOICES;
  let menu: Fold | undefined;
  let theme: Theme | undefined;
  let legend = DEFAULT_CHOICES.legend;
  let legendFull = DEFAULT_CHOICES.legendFull;
  let mapWidth: number | undefined;
  const groups = new Map<PanelGroupId, GroupState>();
  // A Map, then Object.fromEntries: a cluster named like a property of every object still becomes its own key.
  const views = new Map<string, MapView>();
  const rest: (readonly [string, string])[] = [];
  for (const [key, value] of new URLSearchParams(raw)) {
    if (key === 'menu') {
      if (isFold(value)) menu = value;
    } else if (key === 'theme') {
      if (isTheme(value)) theme = value;
    } else if (key === 'legend') {
      if (isFold(value)) legend = value;
    } else if (key === 'legendFull') {
      if (isFold(value)) legendFull = value;
    } else if (key === 'mapWidth') {
      mapWidth = mapWidthOf(value) ?? mapWidth;
    } else if (key.startsWith(GROUP) && isPanelGroup(key.slice(GROUP.length))) {
      if (isGroupState(value)) groups.set(key.slice(GROUP.length) as PanelGroupId, value);
    } else if (key.startsWith(VIEW) && key.length > VIEW.length) {
      if (isMapView(value)) {
        // A cluster written twice takes the place of its last choice, as a change of view moves it last.
        views.delete(key.slice(VIEW.length));
        views.set(key.slice(VIEW.length), value);
      }
    } else {
      rest.push([key, value]);
    }
  }
  return {
    ...(menu === undefined ? {} : { menu }),
    ...(theme === undefined ? {} : { theme }),
    legend,
    legendFull,
    views: Object.fromEntries(views),
    groups: Object.fromEntries(groups),
    ...(mapWidth === undefined ? {} : { mapWidth }),
    rest,
  };
}

function serialised(c: LayoutChoices, views: readonly (readonly [string, MapView])[], rest: readonly (readonly [string, string])[]): string {
  const params = new URLSearchParams();
  if (c.menu !== undefined) params.append('menu', c.menu);
  // Before every view, so the theme is never among what the cap drops.
  if (c.theme !== undefined) params.append('theme', c.theme);
  params.append('legend', c.legend);
  params.append('legendFull', c.legendFull);
  if (c.mapWidth !== undefined) params.append('mapWidth', String(c.mapWidth));
  for (const id of PANEL_GROUPS) {
    const state = c.groups[id];
    if (state !== undefined) params.append(GROUP + id, state);
  }
  for (const [cluster, view] of views) params.append(VIEW + cluster, view);
  for (const [key, value] of rest) params.append(key, value);
  return params.toString();
}

/**
 * The cookie's value for these choices, never over COOKIE_MAX characters, because a browser drops a cookie that is too
 * long and the person would lose every choice at once. The oldest views go first; then, if a later version's keys
 * still do not fit, the oldest of them. The rest is a few short words and always fits.
 */
export function writeChoices(c: LayoutChoices): string {
  let views = Object.entries(c.views);
  let rest = c.rest;
  let value = serialised(c, views, rest);
  while (value.length > COOKIE_MAX && (views.length > 0 || rest.length > 0)) {
    if (views.length > 0) views = views.slice(1);
    else rest = rest.slice(1);
    value = serialised(c, views, rest);
  }
  return value;
}

/** The `document.cookie` line that stores a value for the whole site; Secure where the page came over https. */
export function cookieLine(value: string, secure: boolean): string {
  return `${COOKIE}=${value}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** The choices with this cluster's view, moved last so the cluster a person just used is the last one dropped. */
export function withView(c: LayoutChoices, cluster: string, view: MapView): LayoutChoices {
  const views = Object.entries(c.views).filter(([name]) => name !== cluster);
  return { ...c, views: Object.fromEntries([...views, [cluster, view]]) };
}

/**
 * The view picked for this cluster, if any. `views` is a plain object, so a cluster named like a property every object
 * has (`constructor`) would otherwise read an inherited function as its view; only an own key is a pick.
 */
export function viewOf(c: LayoutChoices, cluster: string): MapView | undefined {
  return Object.hasOwn(c.views, cluster) ? c.views[cluster] : undefined;
}

/** The choices with this theme; every other choice stays as the person left it. */
export function withTheme(c: LayoutChoices, theme: Theme): LayoutChoices {
  return { ...c, theme };
}

/** The theme the page renders in: the choice, or Dark where none was made. */
export function themeOf(c: LayoutChoices): Theme {
  return c.theme ?? 'dark';
}

/** React Flow's colour mode for a theme: it names its two looks `dark` and `light`. */
export function flowColourMode(theme: Theme): 'dark' | 'light' {
  return theme === 'white' ? 'light' : 'dark';
}

/** Whether the legend starts open: the page and full screen each keep their own choice. */
export function legendOpen(c: LayoutChoices, full: boolean): boolean {
  return (full ? c.legendFull : c.legend) === 'expanded';
}
