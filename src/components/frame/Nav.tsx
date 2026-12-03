import type { ReactNode } from 'react';
import type { SignedInBy } from '@/server/signed-in';
import type { FrameData } from '@/server/views';
import { LinkPicker, type PickerChoice } from './LinkPicker';
import { MenuToggle } from './MenuToggle';
import { SignOut } from './SignOut';
import { StateDot } from './StateDot';

export type View = 'overview' | 'map' | 'policies' | 'traffic' | 'findings';

export interface NavProps {
  readonly view: View;
  /** The cluster the page shows, which the views that show one cluster at a time open. */
  readonly cluster?: string;
  readonly clusters: number;
  readonly reachable: number;
  readonly trafficSources: FrameData['trafficSources'];
  readonly findingsSources: FrameData['findingsSources'];
  /** The cluster dropdown's choices, which open the same view for another cluster. */
  readonly choices: readonly PickerChoice[];
  /** Who the page is for (SignedIn.by): a session's tag, which is shown nowhere, or the name the proxy gave. */
  readonly by: SignedInBy;
}

/** The views column's id, which the Menu button names as the part it folds. */
const NAV_ID = 'views-column';

const href = (view: View, cluster?: string) => (view === 'overview' ? '/' : cluster ? `/${view}/${encodeURIComponent(cluster)}` : `/${view}`);

/** The drawing before each view's name. It takes the name's colour; the name alone says the view. */
const ICONS: Record<View, ReactNode> = {
  // Four tiles: every cluster at a glance.
  overview: (
    <>
      <rect x="2" y="2" width="4.5" height="4.5" rx="1" />
      <rect x="9.5" y="2" width="4.5" height="4.5" rx="1" />
      <rect x="2" y="9.5" width="4.5" height="4.5" rx="1" />
      <rect x="9.5" y="9.5" width="4.5" height="4.5" rx="1" />
    </>
  ),
  // Three workloads and the lines between them: who may call whom.
  map: (
    <>
      <circle cx="4" cy="4" r="2.25" />
      <circle cx="12" cy="4" r="2.25" />
      <circle cx="8" cy="12" r="2.25" />
      <path d="M6.25 4 H9.75 M5 6 L7 10 M11 6 L9 10" />
    </>
  ),
  // A policy's page with its lines of rules: the list of policies.
  policies: (
    <>
      <path d="M9 1.75 H4.75 A1.5 1.5 0 0 0 3.25 3.25 V12.75 A1.5 1.5 0 0 0 4.75 14.25 H11.25 A1.5 1.5 0 0 0 12.75 12.75 V5.5 Z" />
      <path d="M9 1.75 V5.5 H12.75 M5.75 8.75 H10.25 M5.75 11.25 H8.5" />
    </>
  ),
  // A measured line that goes on as an arrow: every call measured, inside the cluster and leaving it.
  traffic: <path d="M1.5 8 H3.5 L5.25 3.5 L8 12.5 L9.75 8 H14.5 M12.25 5.75 L14.5 8 L12.25 10.25" />,
  // A shield with a warning mark: the security findings.
  findings: (
    <>
      <path d="M8 1.75 L13.25 3.5 V7.75 C13.25 10.9 11.1 13.1 8 14.25 C4.9 13.1 2.75 10.9 2.75 7.75 V3.5 Z" />
      <path d="M8 5.25 V8.5 M8 10.9 V11" />
    </>
  ),
};

/**
 * netatlas's mark, the drawing of src/app/icon.svg, the tab icon, copied: an open atlas with a route cut out of its two
 * pages. It is drawn here rather than shown as that file, which picks its blue by the reader's system: a light system's
 * blue is 2.69:1 on the column, under the 3:1 a graphic needs. Every shape is currentColor, so it takes the colour the
 * column head gives it. The mask's white keeps the pages and its black cuts the route out of them; they say what the
 * mask lets through and never show. A page shows the logo once, in the column head or on the sign-in page, so the
 * mask's id is not repeated on it.
 */
function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" width="28" height="28">
      <mask id="netatlas-a-knock" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
        <rect width="32" height="32" fill="#fff" />
        <path d="M9 18.5C13 18.5 19 13 23 13" fill="none" stroke="#000" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="9" cy="18.5" r="2.75" fill="#000" />
        <circle cx="23" cy="13" r="2.75" fill="#000" />
      </mask>
      <g mask="url(#netatlas-a-knock)" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M14 9C11.5 7.2 7.5 6.6 4 7V23C7.5 22.6 11.5 23.2 14 25Z" />
        <path d="M18 9C20.5 7.2 24.5 6.6 28 7V23C24.5 22.6 20.5 23.2 18 25Z" />
      </g>
    </svg>
  );
}

/** netatlas's logo, the mark and the name, which a screen reader reads as one picture named by the name alone. */
export function Logo() {
  return (
    <div className="nav-name" role="img" aria-label="netatlas">
      <Mark />
      {/* A folded menu keeps the mark alone. */}
      <span className="nav-text">netatlas</span>
    </div>
  );
}

/**
 * A data source's line: a filled dot while any of its sources answers, an empty ring otherwise. A folded menu shows the
 * dot alone, so the line's words are its tooltip too.
 */
function Source({ live, label }: { live: boolean; label: string }) {
  return (
    <div className="dot-line" title={label}>
      <StateDot live={live} size={8} />
      <span className="nav-text">{label}</span>
    </div>
  );
}

/** The cluster picker's drawing, a stack of layers: a folded menu shows it in place of the cluster's name. */
const CLUSTER_ICON = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" className="icon-stroke cluster-icon">
    <path d="M8 1.75 L14.25 5 L8 8.25 L1.75 5 Z" />
    <path d="M1.75 8 L8 11.25 L14.25 8 M1.75 11 L8 14.25 L14.25 11" />
  </svg>
);

/**
 * The views column: the cluster dropdown under the name, the views, where the data comes from, and Sign out. With
 * login.type proxy, the name the proxy gave stands above Sign out, as login.proxy.writers must write it. The Menu
 * button folds it to a rail of icons, or to a bar above the page on a phone: every word stays in the DOM, hidden from
 * the eye only, so each item keeps its name for assistive technology, and a view's name is its tooltip.
 */
export function Nav({ view, cluster, clusters, reachable, trafficSources, findingsSources, choices, by }: NavProps) {
  const link = (to: View, label: string) => (
    <a className="nav-link" href={href(to, cluster)} aria-current={to === view ? 'page' : undefined} title={label}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="icon-stroke">
        {ICONS[to]}
      </svg>
      <span className="nav-text">{label}</span>
    </a>
  );
  return (
    <nav aria-label="Views" className="nav" id={NAV_ID}>
      <div className="nav-brand">
        <div className="nav-head">
          <Logo />
          <MenuToggle controls={NAV_ID} />
        </div>
        {/* Its text is only a cluster's name, so its label says that it picks the cluster. */}
        <LinkPicker
          icon={CLUSTER_ICON}
          summary={cluster ? <b className="mono nav-text">{cluster}</b> : <b className="nav-text">All clusters</b>}
          menu="Clusters"
          choices={choices}
          label={`Cluster: ${cluster ?? 'All clusters'}`}
        />
      </div>
      <div className="nav-links">
        {link('overview', 'Overview')}
        <div className="nav-label nav-group">
          <span className="nav-text">Network</span>
        </div>
        {link('map', 'Policy map')}
        {link('policies', 'Policies')}
        {link('traffic', 'Traffic')}
        <div className="nav-label nav-group">
          <span className="nav-text">Security</span>
        </div>
        {link('findings', 'Findings')}
      </div>
      <div className="nav-sources">
        <div className="nav-label">Data sources</div>
        <Source live={reachable > 0} label={`Kubernetes API, ${reachable} of ${clusters}`} />
        {trafficSources ? <Source live={trafficSources.live} label={trafficSources.label} /> : null}
        <Source live={findingsSources.live} label={findingsSources.label} />
      </div>
      {'user' in by ? <div className="nav-user">{`Signed in as ${by.user}`}</div> : null}
      <SignOut proxy={'user' in by} />
    </nav>
  );
}

/** The picker's choices: All clusters, then each cluster, opening the same view for it. */
export function clusterChoices(view: View, names: readonly string[], current?: string) {
  return [
    { label: 'All clusters', href: href(view), current: current === undefined },
    ...names.map((name) => ({ label: name, href: href(view === 'overview' ? 'map' : view, name), current: name === current })),
  ];
}
