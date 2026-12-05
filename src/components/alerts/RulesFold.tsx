import type { AlertsView } from '@/model/alerts-page';

/**
 * Kubescape's rules and which rule binding binds each, on and off, behind a disclosure that works without scripts, made
 * as the findings' folds are; its summary counts the rules on. With every cluster shown, a Cluster column comes first.
 * Each word is read from the cluster's Rules objects, so each is a text child.
 * It starts open. A person who closes it keeps it closed while the page's data refreshes: React leaves an attribute
 * alone when its value does not change between renders, so `open` is not written again. A press before the page's
 * script runs can close it before hydration, hence no warning for that difference.
 */
export function RulesFold({ fold, clusters }: { fold: NonNullable<AlertsView['fold']>; clusters: boolean }) {
  return (
    <details className="more-controls" open suppressHydrationWarning>
      <summary className="toggle">
        {/* The words end with a space, so the summary is read `Rules in force 2` rather than `Rules in force2`. */}
        {'Rules in force '}
        <span className="fold-count">{fold.count}</span>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
      </summary>
      <div className="table-box" role="region" aria-label="Rules in force" tabIndex={0}>
        {/* The region names the table, so the table carries no name of its own: a screen reader would say it twice. */}
        <table className="table">
          <thead>
            <tr>
              {clusters ? <th scope="col">Cluster</th> : null}
              <th scope="col">ID</th>
              <th scope="col">Name</th>
              <th scope="col">On or off</th>
              <th scope="col">Severity</th>
              <th scope="col">MITRE tactic</th>
              <th scope="col">MITRE technique</th>
              <th scope="col">Bindings</th>
            </tr>
          </thead>
          <tbody>
            {fold.rows.map((r, i) => (
              // Two clusters can hold the same rule, and one cluster two objects with the same ID.
              <tr key={`${r.cluster} ${r.id} ${i}`}>
                {clusters ? <td className="mono">{r.cluster}</td> : null}
                <td className="mono">{r.id}</td>
                <td>{r.name}</td>
                <td>{r.on}</td>
                <td>{r.severity}</td>
                <td>{r.tactic}</td>
                <td>{r.technique}</td>
                <td className="mono">{r.bindings}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
