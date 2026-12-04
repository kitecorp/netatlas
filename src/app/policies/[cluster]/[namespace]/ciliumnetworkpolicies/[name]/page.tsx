import { notFound } from 'next/navigation';
import { CiliumPolicyView } from '@/components/policies/CiliumPolicyView';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

/** A CiliumNetworkPolicy: shown as its YAML with what netatlas does not evaluate in it, never edited here. */
export default async function CiliumNetworkPolicyPage({ params }: { params: Promise<{ cluster: string; namespace: string; name: string }> }) {
  const signedIn = await requireSession();
  const { cluster, namespace, name } = await params;
  const store = getStore(signedIn);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!c) notFound();
  return <CiliumPolicyView signedIn={signedIn} c={c} policy={{ kind: 'CiliumNetworkPolicy', namespace, name }} renderedAt={new Date().toISOString()} />;
}
