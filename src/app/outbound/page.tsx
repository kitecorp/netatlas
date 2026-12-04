import { Frame } from '@/components/frame/Frame';
import { OutboundPage } from '@/components/outbound/OutboundPage';
import { firstValue } from '@/model/flow';
import { spanOf } from '@/model/span';
import { requireSession } from '@/server/signed-in';
import { askSpan } from '@/server/spans';
import { getStore } from '@/server/store';

export const dynamic = 'force-dynamic';

/**
 * Outbound with All clusters chosen: unlike a map, a table can show every cluster, so the page lists each in name
 * order with its own notes rather than asking for one, every cluster over the same time.
 */
export default async function OutboundIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const signedIn = await requireSession();
  const address = await searchParams;
  const span = spanOf(address.time);
  const store = getStore(signedIn);
  // Only asks: each answer reaches the page as a traffic change, which renders it again.
  if (store) for (const name of store.clusters.keys()) askSpan(store, name, span.key);
  const renderedAt = new Date().toISOString();
  return (
    <Frame signedIn={signedIn} view="outbound" title="Outbound" time={span.key} query={firstValue(address.q) ?? ''} traffic connections renderedAt={renderedAt}>
      <OutboundPage signedIn={signedIn} address={address} span={span} renderedAt={renderedAt} />
    </Frame>
  );
}
