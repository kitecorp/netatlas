import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PolicyFrame } from '@/components/policies/PolicyFrame';
import { forDisplay, toYaml } from '@/editor/yaml';
import { missingPolicyText } from '@/model/policies';
import { policyTitle } from '@/model/page-title';
import { requireSession } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { knownClusterTitle } from '@/server/titles';
import { snapshotOf } from '@/server/views';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ cluster: string; namespace: string; name: string }> }): Promise<Metadata> {
  const { cluster, namespace, name } = await params;
  return knownClusterTitle(cluster, policyTitle('AuthorizationPolicy', cluster, namespace, name));
}

/** An Istio AuthorizationPolicy: shown as its YAML, never edited here. */
export default async function AuthorizationPolicyPage({ params }: { params: Promise<{ cluster: string; namespace: string; name: string }> }) {
  const signedIn = await requireSession();
  const { cluster, namespace, name } = await params;
  const store = getStore(signedIn);
  const c = store ? snapshotOf(store, cluster) : undefined;
  if (!c) notFound();
  const r = c.resources;
  const policies = r && r.authorizationPolicies !== 'not-installed' ? r.authorizationPolicies : [];
  const policy = policies.find((p) => p.metadata.namespace === namespace && p.metadata.name === name);
  return (
    <PolicyFrame signedIn={signedIn} c={c} renderedAt={new Date().toISOString()} current={{ kind: 'AuthorizationPolicy', namespace, name }}>
      {policy ? (
        <section className="yaml-pane" aria-labelledby="policy-title">
          <div className="coverage-kind">Istio AuthorizationPolicy · namespace {namespace}</div>
          <h2 className="editor-title" id="policy-title">
            {name}
          </h2>
          <p className="muted">Shown, not edited here.</p>
          <pre className="yaml">{toYaml(forDisplay(policy))}</pre>
        </section>
      ) : (
        <p className="empty">{missingPolicyText(cluster, r, 'AuthorizationPolicy')}</p>
      )}
    </PolicyFrame>
  );
}
