import type { Metadata } from 'next';
import { ClusterLinks } from '@/components/frame/ChooseCluster';
import { Frame } from '@/components/frame/Frame';
import { TrafficJump } from '@/components/traffic/TrafficJump';
import { TrafficMapPart } from '@/components/traffic/TrafficMapPart';
import { viewTitle } from '@/model/page-title';
import { spanOf } from '@/model/span';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { frameOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: viewTitle('traffic') };

/**
 * The Traffic page with All clusters chosen. A map lays out one cluster's workloads, so the Traffic map part asks for
 * a cluster, linking each; the jump list's Outbound link opens every cluster's Outbound. A time in the address, from
 * the menu's link, is kept in every link, so it reaches the page chosen next.
 */
export default async function TrafficIndex({ searchParams }: { searchParams: Promise<{ time?: string | string[] }> }) {
  const signedIn = await requireSession();
  const time = spanOf((await searchParams).time).key;
  const renderedAt = new Date().toISOString();
  const { names } = frameOf(getStore(signedIn));
  return (
    <Frame signedIn={signedIn} view="traffic" time={time} renderedAt={renderedAt}>
      <main className="parts">
        <div className="parts-top">
          <TrafficJump time={time} />
        </div>
        <TrafficMapPart>
          <p>Choose a cluster to see its traffic.</p>
          <ClusterLinks view="traffic" names={names} time={time} />
        </TrafficMapPart>
      </main>
    </Frame>
  );
}
