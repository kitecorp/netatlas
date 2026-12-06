import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ClusterNote, ClusterNotRead } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { clusterGraph, openText, type ClusterGraph, type WorkloadNode } from '@/model/graph';
import { viewHref } from '@/model/menu';
import { workloadPageTitle } from '@/model/page-title';
import type { ClusterResources, ClusterSnapshot } from '@/model/types';
import { findWorkload, WORKLOAD_TABS, workloadHref, workloadTabsLabel, type WorkloadTab } from '@/model/workloads-page';
import { requireSession, type SignedIn } from '@/server/signed-in';
import { getStore, type ClusterEntry } from '@/server/store';
import { snapshotOf } from '@/server/views';

/** The address of a workload's page: its cluster, and the namespace, kind and name it is found by. */
export interface WorkloadRoute {
  readonly cluster: string;
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
}

/** What every tab of a workload reads: its cluster, and once the cluster's resources were read, the workload itself. */
export type WorkloadAt =
  | { readonly kind: 'not-read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot }
  | { readonly kind: 'read'; readonly entry: ClusterEntry; readonly c: ClusterSnapshot; readonly r: ClusterResources; readonly g: ClusterGraph; readonly workload: WorkloadNode };

/**
 * The cluster and the workload an address names. A cluster the registry does not list, or a workload the cluster does
 * not run, is a 404, as on every page of one cluster; a cluster not read yet cannot tell, so its tabs say it is not read.
 */
export function workloadAt(signedIn: SignedIn, route: WorkloadRoute): WorkloadAt {
  const store = getStore(signedIn);
  const entry = store?.clusters.get(route.cluster);
  const c = store ? snapshotOf(store, route.cluster) : undefined;
  if (!entry || !c) notFound();
  if (!c.resources) return { kind: 'not-read', entry, c };
  const g = clusterGraph(c.resources);
  const workload = findWorkload(g, route.namespace, route.kind, route.name);
  if (!workload) notFound();
  return { kind: 'read', entry, c, r: c.resources, g, workload };
}

/**
 * A workload tab's title: the tab (none for the Summary, the workload's own page), the workload, then its cluster. The
 * address is looked up as the tab looks it up, so one the tab answers with a 404 puts none of its text in a title, and
 * one of a cluster not read yet, which cannot tell, leaves the workload out.
 */
export async function workloadTitle(route: WorkloadRoute, tab: WorkloadTab): Promise<Metadata> {
  const at = workloadAt(await requireSession(), route);
  const label = tab === 'summary' ? null : (WORKLOAD_TABS.find((t) => t.tab === tab)?.label ?? null);
  return { title: workloadPageTitle(at.kind, label, route.cluster, route.namespace, route.name) };
}

/** The workload's name over its namespace and kind, the way back to its cluster's list, and why it is open. */
function WorkloadHead({ cluster, workload: w, open }: { cluster: string; workload: WorkloadNode; open: string | null }) {
  return (
    <div className="workload-head">
      <a className="back-link" href={viewHref('workloads', cluster)}>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
          <path d="M7.5 2.5 L4 6 L7.5 9.5" />
        </svg>
        All workloads in {cluster}
      </a>
      <div className="workload-line">
        namespace {w.namespace} · {w.kind}
      </div>
      <div className="workload-title-row">
        {/* The header's Workloads is the page's one h1; the workload's name heads the rest of it. */}
        <h2 className="workload-title">{w.name}</h2>
        {w.open ? <span className="badge-open">open</span> : null}
      </div>
      {open ? <p className="muted workload-open">{open}</p> : null}
    </div>
  );
}

/** The tabs are links, so each is a URL of its own and works without scripts. */
function WorkloadTabs({ cluster, workload, tab }: { cluster: string; workload: WorkloadNode; tab: WorkloadTab }) {
  return (
    <nav aria-label={workloadTabsLabel(workload.name)} className="tabs">
      {WORKLOAD_TABS.map((t) => (
        <a key={t.tab} className="tab" href={workloadHref(cluster, workload, t.tab)} aria-current={t.tab === tab ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

export interface WorkloadPageProps {
  readonly signedIn: SignedIn;
  readonly cluster: string;
  readonly at: WorkloadAt;
  readonly tab: WorkloadTab;
  /** Controls after the page's title, such as the Findings tab's newest scan. */
  readonly picker?: ReactNode;
  /** Whether the tab shows the workload's alerts, as its Summary and Alerts tabs do: only then does a change of them render it again. */
  readonly alerts?: boolean;
  readonly renderedAt: string;
  /** The tab's own part, under the tab bar; none while the cluster is not read. */
  readonly children?: ReactNode;
}

/**
 * What every tab of a workload shares: the frame under Workloads, the workload's head and the tab bar. Each findings
 * change and each change of the connections renders it again, since the tabs show both.
 */
export function WorkloadPage({ signedIn, cluster, at, tab, picker, alerts = false, renderedAt, children }: WorkloadPageProps) {
  return (
    <Frame signedIn={signedIn} view="workloads" cluster={cluster} findings connections alerts={alerts} picker={picker} renderedAt={renderedAt}>
      <main className="page">
        {at.kind === 'read' ? (
          <>
            <ClusterNote c={at.c} renderedAt={renderedAt} />
            <WorkloadHead cluster={cluster} workload={at.workload} open={openText(at.workload, at.g.ciliumServed)} />
            <WorkloadTabs cluster={cluster} workload={at.workload} tab={tab} />
            {children}
          </>
        ) : (
          <ClusterNotRead c={at.c} renderedAt={renderedAt} />
        )}
      </main>
    </Frame>
  );
}
