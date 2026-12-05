import { LocalTime } from '@/components/frame/LocalTime';
import { EMPTY_READ_AFTER, EMPTY_READ_BEFORE, EMPTY_UNREAD, EMPTY_WORKLOAD_BEFORE, NO_MATCH, type AlertRow, type AlertsView, type EmptyText } from '@/model/alerts-page';

/**
 * Why the table has no row: filters that leave none, no node agent's log read at all, or nothing read since a time. That
 * time can be days old (netatlas keeps it from its first read), so another day says its day, as the Time cells do.
 */
function EmptyLine({ empty }: { empty: EmptyText }) {
  switch (empty.kind) {
    case 'filtered':
      return <>{NO_MATCH}</>;
    case 'unread':
      return <>{EMPTY_UNREAD}</>;
    case 'read':
    case 'read-workload':
      return (
        <>
          {empty.kind === 'read' ? EMPTY_READ_BEFORE : EMPTY_WORKLOAD_BEFORE}
          <LocalTime iso={empty.since} day />
          {EMPTY_READ_AFTER}
        </>
      );
  }
}

/**
 * One alert. Every word of it comes from a node agent's log line, which a process's arguments can fill with anything,
 * so each is a text child React escapes: a message that holds markup shows that markup's characters, and no link is
 * made from it. The workload's link is the workload netatlas found in the cluster, never one the line names.
 */
function Row({ row, clusters }: { row: AlertRow; clusters: boolean }) {
  return (
    <tr>
      {clusters ? <td className="mono">{row.cluster}</td> : null}
      <td>
        {/* An alert can be days old, so a time on another day says the day too. */}
        <LocalTime iso={row.at} day />
      </td>
      <td>{row.workload.href === null ? <span className="mono">{row.workload.text}</span> : <a href={row.workload.href}>{row.workload.text}</a>}</td>
      <td className="mono">{row.container}</td>
      <td>{row.rule}</td>
      <td>{row.severity}</td>
      <td className="what-happened">
        {row.message}
        {row.process === null ? null : <span className="cell-note mono">{row.process}</span>}
      </td>
      <td className="mono">{row.node}</td>
    </tr>
  );
}

/**
 * The alerts read, newest first, or the line that says why there are none. The table is wider than a phone, so its box
 * scrolls sideways and takes the focus, as the Exposure table's does, and the page itself stays as wide as the window.
 * The box carries the name, so the table inside is not announced twice. With every cluster shown, a Cluster column
 * comes first.
 */
export function AlertsTable({ view }: { view: AlertsView }) {
  const columns = view.clusters ? 8 : 7;
  return (
    <div className="table-box" role="region" aria-label="Alerts" tabIndex={0}>
      <table className="table alerts-table">
        <thead>
          <tr>
            {view.clusters ? <th scope="col">Cluster</th> : null}
            <th scope="col">Time</th>
            <th scope="col">Workload</th>
            <th scope="col">Container</th>
            <th scope="col">Rule</th>
            <th scope="col">Severity</th>
            <th scope="col">What happened</th>
            <th scope="col">Node</th>
          </tr>
        </thead>
        <tbody>
          {/* The view gives an empty line exactly when the table it draws has no row. */}
          {view.empty === null ? (
            view.rows.map((row) => <Row key={row.key} row={row} clusters={view.clusters} />)
          ) : (
            <tr>
              <td colSpan={columns} className="empty">
                <EmptyLine empty={view.empty} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
