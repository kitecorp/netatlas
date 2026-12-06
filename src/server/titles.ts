import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { AccessTab } from '@/model/access-page';
import type { View } from '@/model/menu';
import { accessTabTitle, viewTitle } from '@/model/page-title';
import { requireSession } from './signed-in';
import { getStore } from './store';

/**
 * A page of one cluster titled `title`. The session is checked first, as the page checks it, so a request without one is
 * sent to sign in whatever the cluster; then the cluster is looked up, so an address that names one the registry does
 * not hold answers the 404 and the title built from it is never sent.
 */
export async function knownClusterTitle(cluster: string, title: string): Promise<Metadata> {
  const signedIn = await requireSession();
  if (!getStore(signedIn)?.clusters.has(cluster)) notFound();
  return { title };
}

/** A view of one cluster, titled with the view's name. */
export const clusterViewTitle = (view: View, cluster: string): Promise<Metadata> => knownClusterTitle(cluster, viewTitle(view, cluster));

/** One of Access's tabs of a cluster, titled with the tab's label. */
export const accessTitle = (tab: AccessTab, cluster: string): Promise<Metadata> => knownClusterTitle(cluster, accessTabTitle(tab, cluster));
