import type { ReactNode } from 'react';
import type { FrameData } from '@/server/views';
import { LinkPicker, type PickerChoice } from './LinkPicker';
import { StateDot } from './StateDot';

export type View = 'overview' | 'map' | 'policies' | 'traffic' | 'outbound' | 'findings';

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
}

const href = (view: View, cluster?: string) => (view === 'overview' ? '/' : cluster ? `/${view}/${encodeURIComponent(cluster)}` : `/${view}`);

/** A data source's line: a filled dot while any of its sources answers, an empty ring otherwise. */
function Source({ live, children }: { live: boolean; children: ReactNode }) {
  return (
    <div className="dot-line">
      <StateDot live={live} size={8} />
      {children}
    </div>
  );
}

/** The views column: the cluster dropdown under the name, the views, and where the data comes from. */
export function Nav({ view, cluster, clusters, reachable, trafficSources, findingsSources, choices }: NavProps) {
  const link = (to: View, label: string) => (
    <a className="nav-link" href={href(to, cluster)} aria-current={to === view ? 'page' : undefined}>
      {label}
    </a>
  );
  return (
    <nav aria-label="Views" className="nav">
      <div className="nav-brand">
        <div className="nav-name">netatlas</div>
        {/* Its text is only a cluster's name, so its label says that it picks the cluster. */}
        <LinkPicker summary={cluster ? <b className="mono">{cluster}</b> : <b>All clusters</b>} menu="Clusters" choices={choices} label={`Cluster: ${cluster ?? 'All clusters'}`} />
      </div>
      <div className="nav-links">
        {link('overview', 'Overview')}
        <div className="nav-group">Network</div>
        {link('map', 'Policy map')}
        {link('policies', 'Policies')}
        {link('traffic', 'Traffic')}
        {link('outbound', 'Outbound')}
        <div className="nav-group">Security</div>
        {link('findings', 'Findings')}
      </div>
      <div className="nav-sources">
        <div className="eyebrow">Data sources</div>
        <Source live={reachable > 0}>
          Kubernetes API, {reachable} of {clusters}
        </Source>
        {trafficSources ? <Source live={trafficSources.live}>{trafficSources.label}</Source> : null}
        <Source live={findingsSources.live}>{findingsSources.label}</Source>
      </div>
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
