import type { ReactNode } from 'react';
import { ClusterNote } from '@/components/frame/ClusterNote';
import { Frame } from '@/components/frame/Frame';
import { LinkPicker } from '@/components/frame/LinkPicker';
import { compareText, refOf } from '@/model/classes';
import { pickerLabel, policyHref } from '@/model/policies';
import type { ClusterSnapshot, PolicyRef } from '@/model/types';
import type { SignedIn } from '@/server/signed-in';

/**
 * The frame of one policy's page: the views, the header with the policy picker (no search), and the cluster's note when
 * it is not live. A suggestion's page has no `current` policy, so no picker. The picker lists every policy of every kind
 * the cluster serves, cluster-wide ones first. `connections` renders the page again when the records Kubescape saw
 * change.
 */
export function PolicyFrame({ signedIn, c, current, connections, renderedAt, children }: { signedIn: SignedIn; c: ClusterSnapshot; current?: PolicyRef; connections?: boolean; renderedAt: string; children: ReactNode }) {
  const r = c.resources;
  const refs: PolicyRef[] = r
    ? [
        ...r.networkPolicies.map(refOf),
        ...(r.ciliumPolicies === 'not-installed' ? [] : r.ciliumPolicies.map(refOf)),
        ...(r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies.map(refOf)),
      ].sort((a, b) => compareText(a.namespace, b.namespace) || compareText(a.name, b.name) || compareText(a.kind, b.kind))
    : [];
  const same = (a: PolicyRef) => a.kind === current?.kind && a.namespace === current.namespace && a.name === current.name;
  const picker = current ? (
    <LinkPicker
      plain
      summary={<span className="mono">{pickerLabel(current, refs)}</span>}
      menu="Policies"
      choices={refs.map((p) => ({ label: pickerLabel(p, refs), href: policyHref(c.name, p), current: same(p) }))}
    />
  ) : undefined;
  return (
    <Frame signedIn={signedIn} view="policies" title="Policies" cluster={c.name} picker={picker} {...(connections ? { connections } : {})} renderedAt={renderedAt}>
      <main className="page">
        <ClusterNote c={c} renderedAt={renderedAt} />
        {children}
      </main>
    </Frame>
  );
}
