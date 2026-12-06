import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Frame } from '@/components/frame/Frame';
import { OutboundPage } from '@/components/outbound/OutboundPage';
import { firstValue } from '@/model/flow';
import { spanOf } from '@/model/span';
import { requireSession } from '@/server/signed-in';
import { askSpan } from '@/server/spans';
import { getStore } from '@/server/store';
import { clusterViewTitle } from '@/server/titles';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('outbound', (await params).cluster);
}

/**
 * What leaves one cluster: what its policies allow out, what Istio measured over the time chosen and what Kubescape
 * saw, with the search and the time in the address. A name the registry does not list is a 404, as on every page of
 * one cluster. Each traffic poll, each answer for the time and each change of the connections Kubescape saw renders it
 * again.
 */
export default async function ClusterOutbound({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const address = await searchParams;
  const store = getStore(signedIn);
  if (!store || !snapshotOf(store, cluster)) notFound();
  const span = spanOf(address.time);
  // Only asks: the answer reaches the page as a traffic change, which renders it again.
  askSpan(store, cluster, span.key);
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="outbound" cluster={cluster} time={span.key} query={firstValue(address.q) ?? ''} traffic connections renderedAt={renderedAt}>
      <OutboundPage signedIn={signedIn} cluster={cluster} address={address} span={span} renderedAt={renderedAt} />
    </Frame>
  );
}
