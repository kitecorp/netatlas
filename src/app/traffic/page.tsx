import { ClusterLinks } from '@/components/frame/ChooseCluster';
import { Frame } from '@/components/frame/Frame';
import { OutboundPart } from '@/components/outbound/OutboundPart';
import { TrafficJump } from '@/components/traffic/TrafficJump';
import { TrafficMapPart } from '@/components/traffic/TrafficMapPart';
import { firstValue } from '@/model/flow';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { frameOf } from '@/server/views';

export const dynamic = 'force-dynamic';

/**
 * The Traffic page with All clusters chosen. A map lays out one cluster's workloads, so the Traffic map part asks for
 * a cluster, linking each; Outbound lists every cluster, each with its own notes, as the old all-clusters address did.
 */
export default async function TrafficIndex({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { q } = await searchParams;
  const renderedAt = new Date().toISOString();
  const { names } = frameOf(getStore(signedIn));
  return (
    <Frame signedIn={signedIn} view="traffic" title="Traffic" traffic connections renderedAt={renderedAt}>
      <main className="parts">
        <div className="parts-top">
          <TrafficJump />
        </div>
        <TrafficMapPart>
          <p>Choose a cluster to see its traffic.</p>
          <ClusterLinks view="traffic" names={names} />
        </TrafficMapPart>
        <OutboundPart signedIn={signedIn} query={firstValue(q) ?? ''} renderedAt={renderedAt} />
      </main>
    </Frame>
  );
}
