import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Editor } from '@/components/editor/Editor';
import { PolicyFrame } from '@/components/policies/PolicyFrame';
import { offersNetatlasAccount } from '@/model/netatlas-account';
import { policyTitle } from '@/model/page-title';
import { coverage, missingPolicyText } from '@/model/policies';
import { tokenDestination } from '@/model/token-destination';
import { serverSettings } from '@/server/settings';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { knownClusterTitle } from '@/server/titles';
import { snapshotOf, tokenHint } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string; namespace: string; name: string }> }): Promise<Metadata> {
  const { cluster, namespace, name } = await params;
  return knownClusterTitle(cluster, policyTitle('NetworkPolicy', cluster, namespace, name));
}

/** The editor of one NetworkPolicy, as the cluster has it now. */
export default async function NetworkPolicyPage({ params }: { params: Promise<{ cluster: string; namespace: string; name: string }> }) {
  const signedIn = await requireSession();
  const { cluster, namespace, name } = await params;
  const store = getStore(signedIn);
  const entry = store?.clusters.get(cluster);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!entry || !c) notFound();
  const r = c.resources;
  const policy = r?.networkPolicies.find((p) => p.metadata.namespace === namespace && p.metadata.name === name);
  return (
    <PolicyFrame signedIn={signedIn} c={c} renderedAt={new Date().toISOString()} current={{ kind: 'NetworkPolicy', namespace, name }}>
      {r && policy ? (
        <Editor
          cluster={cluster}
          policy={policy}
          coverage={coverage(policy, r)}
          tokenHint={tokenHint(entry.config)}
          // The store's entry, which Apply's write reads its cluster from (applyDepsFor), so the line names the server the token is sent to.
          tokenGoesTo={tokenDestination(entry.config)}
          reachable={c.status.state === 'reachable'}
          offersNetatlas={offersNetatlasAccount(serverSettings().mode, signedIn.writes)}
        />
      ) : (
        <p className="empty">{missingPolicyText(cluster, r, 'NetworkPolicy')}</p>
      )}
    </PolicyFrame>
  );
}
