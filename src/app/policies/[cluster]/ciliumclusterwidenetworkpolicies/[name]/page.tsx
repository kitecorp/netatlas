import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CiliumPolicyView } from '@/components/policies/CiliumPolicyView';
import { policyTitle } from '@/model/page-title';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { knownClusterTitle } from '@/server/titles';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string; name: string }> }): Promise<Metadata> {
  const { cluster, name } = await params;
  return knownClusterTitle(cluster, policyTitle('CiliumClusterwideNetworkPolicy', cluster, null, name));
}

/**
 * A CiliumClusterwideNetworkPolicy: shown as its YAML with what netatlas does not evaluate in it, never edited here. It
 * belongs to no namespace, so its address has none, and the model names it with the namespace `''`.
 */
export default async function CiliumClusterwideNetworkPolicyPage({ params }: { params: Promise<{ cluster: string; name: string }> }) {
  const signedIn = await requireSession();
  const { cluster, name } = await params;
  const store = getStore(signedIn);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!c) notFound();
  return <CiliumPolicyView signedIn={signedIn} c={c} policy={{ kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name }} renderedAt={new Date().toISOString()} />;
}
