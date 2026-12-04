import { ClusterNote } from '@/components/frame/ClusterNote';
import { ClusterSection } from '@/components/frame/ClusterSection';
import { SuggestedList } from '@/components/suggestion/SuggestedList';
import { count, POLICY_KIND_TEXT } from '@/model/format';
import type { PolicyGroupRows, SuggestedRow } from '@/model/policies';
import type { ClusterSnapshot } from '@/model/types';
import { KIND_TEXT_LOOK } from './kind-look';

export interface PolicyGroup extends PolicyGroupRows {
  readonly snapshot: ClusterSnapshot;
  /** The cluster's rows of Kubescape's suggestions. */
  readonly suggested: readonly SuggestedRow[];
}

/**
 * The policies of each cluster, one table per cluster in the registry's order; a name opens the policy.
 * A cluster that is not live says how old its data is, and a kind netatlas may not read says so. Under
 * each, the NetworkPolicies Kubescape suggests for its workloads.
 */
export function PolicyList({ groups, renderedAt }: { groups: readonly PolicyGroup[]; renderedAt: string }) {
  return (
    <>
      {groups.map((g) => (
        <ClusterSection key={g.cluster} cluster={g.cluster}>
          <ClusterNote c={g.snapshot} renderedAt={renderedAt} />
          {g.cannotRead.map((line) => (
            <p key={line} className="banner">
              {line}
            </p>
          ))}
          {g.rows.length ? (
            <div className="table-box">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Policy</th>
                    <th scope="col">Namespace</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Covers</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.href}>
                      <td className="name">
                        <a href={r.href}>{r.name}</a>
                      </td>
                      {/* A cluster-wide policy has no namespace (`''`): its cell says so in words, never in a namespace's monospace. */}
                      {r.namespace ? (
                        <td className="mono">{r.namespaceText}</td>
                      ) : (
                        <td>
                          <span className="ns-wide">{r.namespaceText}</span>
                        </td>
                      )}
                      <td className={KIND_TEXT_LOOK[r.kind]}>{POLICY_KIND_TEXT[r.kind]}</td>
                      <td>
                        <span title={r.covers.join(', ')}>covers {count(r.covers.length, 'workload', 'workloads')}</span>
                        {r.notes.map((n) => (
                          <span key={n} className="panel-note warn-text">
                            {' '}
                            · {n}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : g.empty ? (
            <p className="empty">{g.empty}</p>
          ) : null}
          <SuggestedList cluster={g.cluster} rows={g.suggested} />
        </ClusterSection>
      ))}
    </>
  );
}
