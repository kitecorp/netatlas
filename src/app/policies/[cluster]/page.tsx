import type { Metadata } from 'next';
import { PoliciesView } from '@/components/policies/PoliciesView';
import { firstValue } from '@/model/flow';
import { requireSession } from '@/server/signed-in';
import { clusterViewTitle } from '@/server/titles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  return clusterViewTitle('policies', (await params).cluster);
}

/** One cluster's policies. */
export default async function ClusterPolicies({ params, searchParams }: { params: Promise<{ cluster: string }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const signedIn = await requireSession();
  const { cluster } = await params;
  const { q } = await searchParams;
  return <PoliciesView signedIn={signedIn} cluster={cluster} query={firstValue(q) ?? ''} renderedAt={new Date().toISOString()} />;
}
