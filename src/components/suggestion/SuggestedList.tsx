import { workloadText } from '@/model/format';
import type { SuggestedRow } from '@/model/policies';

/**
 * A cluster's part of the Policies view's `Suggested by Kubescape`: one row per workload with a current record, open
 * workloads first (suggestedRows). A workload's name opens the page of the NetworkPolicy Kubescape suggests for it.
 */
export function SuggestedList({ cluster, rows }: { cluster: string; rows: readonly SuggestedRow[] }) {
  if (!rows.length) return null;
  const id = `suggested-${cluster}`;
  return (
    <section className="section" aria-labelledby={id}>
      <h3 className="section-title" id={id}>
        Suggested by Kubescape
      </h3>
      <p className="muted">A NetworkPolicy for each workload Kubescape has a record of, built from the connections it saw while it learned the workload. Open workloads first.</p>
      <div className="table-box">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Workload</th>
              <th scope="col">State</th>
              <th scope="col">NetworkPolicies</th>
              <th scope="col">Open</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.href}>
                <td className="name">
                  <a href={r.href}>{workloadText(r.namespace, r.name)}</a>
                </td>
                <td>{r.state}</td>
                <td className="muted">{r.selectedBy}</td>
                <td>{r.open ? <span className="badge-open">open</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
