import { notFound } from 'next/navigation';
import { Frame } from '@/components/frame/Frame';
import { policyRows, suggestedRows } from '@/model/policies';
import type { SignedIn } from '@/server/signed-in';
import { getStore } from '@/server/store';
import { snapshots } from '@/server/views';
import { PolicyList } from './PolicyList';

/**
 * The policy list of every cluster, or of one; both pages render it, each cluster's policies followed by the ones
 * Kubescape suggests for its workloads. The search is the URL's `q`, and applies to both.
 */
export function PoliciesView({ signedIn, cluster, query, renderedAt }: { signedIn: SignedIn; cluster?: string; query: string; renderedAt: string }) {
  const store = getStore(signedIn);
  const clusters = store ? snapshots(store) : [];
  if (cluster !== undefined && !clusters.some((c) => c.name === cluster)) notFound();
  const byName = new Map(clusters.map((c) => [c.name, c]));
  const filter = { ...(cluster === undefined ? {} : { cluster }), query };
  const suggested = Map.groupBy(suggestedRows(clusters, filter), (r) => r.cluster);
  const groups = policyRows(clusters, filter).flatMap((g) => {
    const c = byName.get(g.cluster);
    return c ? [{ ...g, snapshot: c, suggested: suggested.get(g.cluster) ?? [] }] : [];
  });
  // The suggestions follow the records Kubescape saw, so a change of them renders the view again.
  return (
    <Frame signedIn={signedIn} view="policies" title="Policies" {...(cluster === undefined ? {} : { cluster })} connections search={{ value: query, placeholder: 'workload, label or policy' }} renderedAt={renderedAt}>
      <main className="page">
        <PolicyList groups={groups} renderedAt={renderedAt} />
      </main>
    </Frame>
  );
}
