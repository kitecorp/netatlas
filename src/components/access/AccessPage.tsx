import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import type { AccessResult } from '@/model/access-evaluate';
import { ACCESS_TABS, ACCESS_TABS_LABEL, accessLead, accessState, accessTabHref, keptInPartLine, type AccessTab } from '@/model/access-page';
import { refusedOffer } from '@/model/alerts-page';
import type { ClusterResources, ClusterSnapshot } from '@/model/types';
import { accessRules } from '@/server/krane-rules';
import { serverSettings } from '@/server/settings';
import type { SignedIn } from '@/server/signed-in';
import { getStore, type ClusterEntry } from '@/server/store';
import { alertsGrantHint, snapshotOf } from '@/server/views';
import { AccessState } from './AccessState';

/** What every tab of Access reads: the cluster, and once its four kinds were read, Krane's rules evaluated on them. */
export type AccessAt =
  | { readonly kind: 'not-read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot }
  | { readonly kind: 'refused'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot; readonly lines: readonly string[] }
  | { readonly kind: 'read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot; readonly r: ClusterResources; readonly result: AccessResult };

/** The cluster an address names; one the registry does not list is a 404, as on every page of one cluster. */
export function accessAt(signedIn: SignedIn, cluster: string): AccessAt {
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const state = accessState(c, accessRules());
  if (state.kind === 'not-read' || !c.resources) return { kind: 'not-read', entry, c };
  if (state.kind === 'refused') return { kind: 'refused', entry, c, lines: state.lines };
  return { kind: 'read', entry, c, r: c.resources, result: state.result };
}

/**
 * How a role gets the four kinds. A cluster added on the page is set up again, unless an access release of the chart
 * was installed there before it: the setup then made nothing, and the release grants the role, so it is named too, as
 * the Alerts page names it for the node agent's log.
 */
export function accessHints(signedIn: SignedIn, cluster: string, entry: ClusterEntry) {
  return {
    hints: alertsGrantHint(entry.config, serverSettings().mode),
    offer: refusedOffer(cluster, entry.config.login.type === 'added', signedIn.writes),
  };
}

/** The tabs are links, so each is a URL of its own and works without scripts. */
function AccessTabs({ cluster, tab }: { cluster: string; tab: AccessTab }) {
  return (
    <nav aria-label={ACCESS_TABS_LABEL} className="tabs">
      {ACCESS_TABS.map((t) => (
        <a key={t.tab} className="tab" href={accessTabHref(cluster, t.tab)} aria-current={t.tab === tab ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

export interface AccessPageProps {
  readonly signedIn: SignedIn;
  readonly cluster: string;
  readonly at: AccessAt;
  readonly tab: AccessTab;
  /** Whether the tab shows Kubescape's findings (the Findings tab's marks and RBAC records): only then does a change of them render it again. */
  readonly findings?: boolean;
  readonly renderedAt: string;
  /** The tab's own part, under the tab list; drawn only once the four kinds were read. */
  readonly children?: ReactNode;
}

/**
 * What every tab of Access shares: the frame, the cluster's note, the lead, then the tab list and the tab, or, while a
 * kind is refused, the state alone. The page reads the store only; each change of the cluster's resources renders it
 * again.
 *
 * Every tab but the Overview, which says it in its own lines, says when an object was kept only in part: each tab shows
 * what the part kept grants.
 */
export function AccessPage({ signedIn, cluster, at, tab, findings = false, renderedAt, children }: AccessPageProps) {
  const keptInPart = at.kind === 'read' && tab !== 'overview' ? keptInPartLine(at.result) : null;
  return (
    <Frame signedIn={signedIn} view="access" title="Access" cluster={cluster} findings={findings} renderedAt={renderedAt}>
      <main className="page">
        {at.kind === 'not-read' ? (
          <ClusterNotRead c={at.c} renderedAt={renderedAt} />
        ) : (
          <>
            <ClusterNote c={at.c} renderedAt={renderedAt} />
            <p className="muted findings-lead">{accessLead(cluster)}</p>
            {at.kind === 'refused' ? (
              <AccessState lines={at.lines} {...accessHints(signedIn, cluster, at.entry)} />
            ) : (
              <>
                <AccessTabs cluster={cluster} tab={tab} />
                {keptInPart === null ? null : <p className="muted findings-lead">{keptInPart}</p>}
                {children}
              </>
            )}
          </>
        )}
      </main>
    </Frame>
  );
}
