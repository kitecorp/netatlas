import type { ReactNode } from 'react';
import { allClustersLabel, clusterLabel } from '@/model/freshness';
import { readLayoutChoices } from '@/server/layout-choices';
import type { SignedIn } from '@/server/signed-in';
import { getStore, renderedVersion } from '@/server/store';
import { frameOf, snapshotOf } from '@/server/views';
import { FrameShell } from './FrameShell';
import { Header } from './Header';
import { clusterChoices, Nav, type View } from './Nav';
import { OutsidePress } from './OutsidePress';

export interface FrameProps {
  /** The page's session, which the frame reads the store with, and whose person the views column names. */
  readonly signedIn: SignedIn;
  readonly view: View;
  readonly title: string;
  /** The cluster the page shows; every cluster when absent. */
  readonly cluster?: string;
  /** Whether the page shows traffic: only then does a traffic poll render it again. */
  readonly traffic?: boolean;
  /** Whether the page shows findings: only then does a findings change render it again. */
  readonly findings?: boolean;
  /** Whether the page shows the connections Kubescape saw: only then does a change of them render it again. */
  readonly connections?: boolean;
  readonly search?: { readonly value: string; readonly placeholder: string };
  /** Controls after the page's title, such as the policy picker. */
  readonly picker?: ReactNode;
  /** When the server rendered the page, which every age on it counts from. */
  readonly renderedAt: string;
  readonly children: ReactNode;
}

/** Every page's frame: the views column with the cluster dropdown under the name, and the header with the search and the live status. */
export async function Frame({ signedIn, view, title, cluster, traffic, findings, connections, search, picker, renderedAt, children }: FrameProps) {
  const store = getStore(signedIn);
  // The version taken at the request's first read of the store, before the page read any of what it shows.
  const since = renderedVersion();
  const { names, reachable, trafficSources, findingsSources } = frameOf(store);
  const c = cluster === undefined || !store ? undefined : snapshotOf(store, cluster);
  const label = c ? clusterLabel(c) : allClustersLabel(reachable, names.length);
  const choices = await readLayoutChoices();
  const live = {
    ...(cluster === undefined ? {} : { cluster }),
    ...(traffic ? { traffic } : {}),
    ...(findings ? { findings } : {}),
    ...(connections ? { connections } : {}),
    ...(since === undefined ? {} : { since }),
    state: label.state,
    ...(label.age ? { age: { lead: label.age.lead, at: label.age.at.toISOString() } } : {}),
    renderedAt,
  };
  return (
    // `auto` until the person folds or opens the menu: the stylesheet then decides from the window's width.
    <FrameShell menu={choices.menu ?? 'auto'}>
      <Nav
        view={view}
        {...(cluster === undefined ? {} : { cluster })}
        clusters={names.length}
        reachable={reachable}
        trafficSources={trafficSources}
        findingsSources={findingsSources}
        choices={clusterChoices(view, names, cluster)}
        by={signedIn.by}
      />
      <div className="frame-main">
        <Header title={title} {...(search ? { search } : {})} live={live}>
          {picker}
        </Header>
        {children}
      </div>
      <OutsidePress />
    </FrameShell>
  );
}
