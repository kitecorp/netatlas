import type { Metadata } from 'next';
import { AccessOverview } from '@/components/access/AccessOverview';
import { AccessPage, accessAt } from '@/components/access/AccessPage';
import { overviewOf } from '@/model/access-page';
import { requireSession } from '@/server/signed-in';
import { accessTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return accessTitle('overview', (await params).cluster);
}

/**
 * Access's Overview: how many of Krane's rules each grade holds in one cluster, and the subjects the most danger rules
 * name. The page reads the store only; each change of the cluster's resources renders it again.
 */
export default async function AccessOverviewPage({ params }: { params: Promise<{ cluster: string }> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const at = accessAt(signedIn, cluster);
  return (
    <AccessPage signedIn={signedIn} cluster={cluster} at={at} tab="overview" renderedAt={new Date().toISOString()}>
      {at.kind === 'read' ? <AccessOverview overview={overviewOf(at.result)} /> : null}
    </AccessPage>
  );
}
