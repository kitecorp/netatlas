import { LocalTime } from '@/components/frame/LocalTime';
import type { OtherRow } from '@/model/findings';
import { CountCells, FindingsHead } from './FindingsTable';

export interface OtherResourcesProps {
  readonly cluster: string;
  readonly rows: readonly OtherRow[];
  /** What the table says when it lists no row (`noOtherText`). */
  readonly empty: string;
}

/**
 * Kubescape's configuration results about things that are not workloads, as `otherRows` gives them: an RBAC
 * record names its role and binding, which tell it apart from its ServiceAccount's own scan. The box carries
 * the name, as the Workloads table's does, so the table inside is not announced twice.
 */
export function OtherResources({ cluster, rows, empty }: OtherResourcesProps) {
  return (
    <div className="table-box" role="region" aria-label={`Other resources of ${cluster}`} tabIndex={0}>
      <table className="table findings-table">
        <thead>
          <FindingsHead lead={['Kind', 'Namespace', 'Name', 'Binding']} sides={['Failed controls']} />
        </thead>
        <tbody>
          {rows.length ? null : (
            <tr>
              <td colSpan={9} className="empty">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((o) => (
            <tr key={`${o.record.namespace}/${o.record.name}`}>
              <td>{o.kind}</td>
              <td className="mono">{o.namespace ?? 'cluster-wide'}</td>
              <th scope="row" className="mono">
                {o.name}
              </th>
              <td className="mono">{o.rbac ? `role ${o.rbac.role}, binding ${o.rbac.binding}` : null}</td>
              <CountCells counts={o.failed} />
              <td className="age muted">
                <LocalTime iso={o.scannedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
