import { ciliumForDisplay, toYaml } from '@/editor/yaml';
import { POLICY_KIND_TEXT } from '@/model/format';
import { missingPolicyText, policyRows } from '@/model/policies';
import type { ClusterSnapshot, PolicyRef } from '@/model/types';
import type { SignedIn } from '@/server/signed-in';
import { PolicyFrame } from './PolicyFrame';

export interface CiliumPolicyViewProps {
  readonly signedIn: SignedIn;
  readonly c: ClusterSnapshot;
  /** The policy the address names; a cluster-wide one has the namespace `''`. */
  readonly policy: PolicyRef & { readonly kind: 'CiliumNetworkPolicy' | 'CiliumClusterwideNetworkPolicy' };
  readonly renderedAt: string;
}

/**
 * The page of one Cilium policy, of either kind, as the AuthorizationPolicy's page is built: its kind and where it
 * applies, its name, its YAML, never edited here, and under it the policy list's notes on it (Cilium's refusal, what
 * Cilium does not enforce, what netatlas does not evaluate), so a person reads why its lines are missing or unsure.
 */
export function CiliumPolicyView({ signedIn, c, policy: ref, renderedAt }: CiliumPolicyViewProps) {
  const r = c.resources;
  const policies = r && r.ciliumPolicies !== 'not-installed' ? r.ciliumPolicies : [];
  const same = (p: { readonly kind: string; readonly namespace: string; readonly name: string }) => p.kind === ref.kind && p.namespace === ref.namespace && p.name === ref.name;
  const policy = policies.find((p) => same({ kind: p.kind, namespace: p.metadata.namespace, name: p.metadata.name }));
  const notes = policy ? (policyRows([c], { cluster: c.name })[0]?.rows.find(same)?.notes ?? []) : [];
  const where = ref.namespace ? `namespace ${ref.namespace}` : 'cluster-wide';
  return (
    <PolicyFrame signedIn={signedIn} c={c} renderedAt={renderedAt} current={ref}>
      {policy ? (
        <section className="yaml-pane" aria-labelledby="policy-title">
          <div className="coverage-kind coverage-kind-cilium">{`${POLICY_KIND_TEXT[ref.kind]} · ${where}`}</div>
          <h2 className="editor-title" id="policy-title">
            {ref.name}
          </h2>
          <p className="muted">Shown, not edited here.</p>
          <pre className="yaml">{toYaml(ciliumForDisplay(policy))}</pre>
          {notes.length ? (
            <section className="policy-notes" aria-labelledby="policy-notes-title">
              <h3 id="policy-notes-title">Notes on this policy</h3>
              <ul>
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </section>
      ) : (
        <p className="empty">{missingPolicyText(c.name, r, ref.kind)}</p>
      )}
    </PolicyFrame>
  );
}
