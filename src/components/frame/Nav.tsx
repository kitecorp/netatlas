import { Fragment, type ReactNode } from 'react';
import { MENU, viewHref, type View } from '@/model/menu';
import type { SpanKey } from '@/model/span';
import type { SignedInBy } from '@/server/signed-in';
import { LinkPicker, type PickerChoice } from './LinkPicker';
import { MenuToggle } from './MenuToggle';
import { SignOut } from './SignOut';
import { ThemeSwitch } from './ThemeSwitch';

export interface NavProps {
  readonly view: View;
  /** The cluster the page shows, which the views that show one cluster at a time open. */
  readonly cluster?: string;
  /** The time the page shows, which the links to the views that show a time keep. */
  readonly time?: SpanKey;
  /** The cluster dropdown's choices, which open the same view for another cluster. */
  readonly choices: readonly PickerChoice[];
  /** Who the page is for (SignedIn.by): a session's tag, which is shown nowhere, or the name the proxy gave. */
  readonly by: SignedInBy;
}

/** The views column's id, which the Menu button names as the part it folds. */
const NAV_ID = 'views-column';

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
  // A list of boxes, each with its pod's dot: every workload, one per row.
  workloads: (
    <>
      <rect x="2" y="2.25" width="12" height="4.5" rx="1.25" />
      <rect x="2" y="9.25" width="12" height="4.5" rx="1.25" />
      <path d="M4.75 4.5 H5 M4.75 11.5 H5" />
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
  // An arrow leaving a box through its open side: what leaves the cluster.
  outbound: <path d="M7 2.5 H3.75 A1.5 1.5 0 0 0 2.25 4 V12 A1.5 1.5 0 0 0 3.75 13.5 H7 M6.5 8 H14.25 M11.75 5.5 L14.25 8 L11.75 10.5" />,
  // An arrow entering a box through its open side, the mirror of Outbound: the ways into the cluster from outside it.
  exposure: <path d="M9 2.5 H12.25 A1.5 1.5 0 0 1 13.75 4 V12 A1.5 1.5 0 0 1 12.25 13.5 H9 M1.75 8 H9.5 M7 5.5 L9.5 8 L7 10.5" />,
  // A shield with a warning mark: the security findings.
  findings: (
    <>
      <path d="M8 1.75 L13.25 3.5 V7.75 C13.25 10.9 11.1 13.1 8 14.25 C4.9 13.1 2.75 10.9 2.75 7.75 V3.5 Z" />
      <path d="M8 5.25 V8.5 M8 10.9 V11" />
    </>
  ),
  // A bell: what the node agent raised.
  alerts: <path d="M4 11 V7.25 A4 4 0 0 1 12 7.25 V11 L13.25 12.25 H2.75 Z M6.5 14.25 H9.5" />,
  // A key: who may open what in the cluster.
  access: (
    <>
      <circle cx="5" cy="8" r="2.75" />
      <path d="M7.75 8 H14.25 M11.5 8 V10.5 M14 8 V10" />
    </>
  ),
};

/**
 * netatlas's mark, the drawing of src/app/icon.svg, the tab icon, copied: an open atlas with a route cut out of its two
 * pages. It is drawn here rather than shown as that file, which picks its blue by the reader's system, not by the
 * page's theme: a light system's blue is 2.69:1 on the Dark column, and a dark system's 2.02:1 on the White one, each
 * under the 3:1 a graphic needs. Every shape is currentColor, so it takes the colour the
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
      {/* A folded menu and the phone's bar keep the mark alone. */}
      <span className="nav-text">netatlas</span>
    </div>
  );
}

/**
 * The cluster picker's drawing, a stack of layers: a folded menu shows it in place of the cluster's name, and the
 * phone's bar before the name.
 */
const CLUSTER_ICON = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" className="icon-stroke cluster-icon">
    <path d="M8 1.75 L14.25 5 L8 8.25 L1.75 5 Z" />
    <path d="M1.75 8 L8 11.25 L14.25 8 M1.75 11 L8 14.25 L14.25 11" />
  </svg>
);

/**
 * The views column: the cluster dropdown under the name, the views, Theme, and Sign out. Where the data comes from is
 * in the header, which every page shows, so the column has room for more views. With login.type proxy, the name the
 * proxy gave stands above Sign out, as login.proxy.writers must write it. The Menu button folds it to a rail of icons:
 * every word stays in the DOM, hidden from the eye only, so each item keeps its name for assistive technology, and a
 * view's name is its tooltip. Theme alone becomes one square there, whose name says the theme. On a phone it is a bar above the page with the mark, the cluster picker and Menu, which
 * opens the views, Theme, the person and Sign out under it by name.
 */
export function Nav({ view, cluster, time, choices, by }: NavProps) {
  const link = (to: View, label: string) => (
    <a key={to} className="nav-link" href={viewHref(to, cluster, time)} aria-current={to === view ? 'page' : undefined} title={label}>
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
      {/* What the phone's Menu opens under its bar; beside the page it is no box of its own. */}
      <div className="nav-list">
        <div className="nav-links">
          {MENU.map(({ group, items }) => (
            <Fragment key={group ?? ''}>
              {group ? (
                <div className="nav-label nav-group">
                  <span className="nav-text">{group}</span>
                </div>
              ) : null}
              {items.map((item) => link(item.view, item.label))}
            </Fragment>
          ))}
        </div>
        <ThemeSwitch />
        {'user' in by ? <div className="nav-user">{`Signed in as ${by.user}`}</div> : null}
        <SignOut proxy={'user' in by} />
      </div>
    </nav>
  );
}
