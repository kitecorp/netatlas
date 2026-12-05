import { workloadHref, type WorkloadRow, type WorkloadsView } from '@/model/workloads-page';

/** The table's columns; a namespace's row spans them all. */
const COLUMNS = 10;

/** A column name, with the line that says how its cells read under it. */
function Head({ name, line, num = false }: { name: string; line?: string; num?: boolean }) {
  return (
    <th scope="col" className={num ? 'num' : undefined}>
      {name}
      {line ? <span className="th-line">{line}</span> : null}
    </th>
  );
}

/** A line of the Policies cell: the line that says the workload is open as the badge, its words whole inside it, any other as text. */
function PolicyLine({ line, openLine }: { line: string; openLine: string | null }) {
  return line === openLine ? <span className="badge-open">{line}</span> : <>{line}</>;
}

/** The Policies cell: one line, or each of its lines under the other. */
function PoliciesCell({ lines, openLine }: { lines: readonly string[]; openLine: string | null }) {
  const [first] = lines;
  if (lines.length < 2) return first === undefined ? null : <PolicyLine line={first} openLine={openLine} />;
  return (
    <ul className="cell-lines">
      {lines.map((line) => (
        <li key={line}>
          <PolicyLine line={line} openLine={openLine} />
        </li>
      ))}
    </ul>
  );
}

/** A side's cell: the model's words whole, in the open colour when a critical or high count is above 0, as on Findings. */
function FiguresCell({ text, severe }: { text: string; severe: boolean }) {
  return <td className={severe ? 'figures num-severe' : 'figures'}>{text}</td>;
}

function Row({ cluster, row }: { cluster: string; row: WorkloadRow }) {
  return (
    <tr>
      {/* The name heads its row, so a screen reader names the workload with each cell it reads. */}
      <th scope="row" className="name row-name">
        <a href={workloadHref(cluster, row)}>{row.name}</a>
      </th>
      <td>{row.kind}</td>
      <td className="num">{row.pods}</td>
      {/* The accounts the pods run as, by name: the namespace is the row's group's. */}
      <td className="mono">{row.runsAs}</td>
      <td>
        <PoliciesCell lines={row.policies} openLine={row.openLine} />
      </td>
      <td className="ways-in-cell">
        {row.waysIn}
        {/* Under the count, where a way in first reaches the workload and how many lines netatlas cannot tell about. */}
        {row.waysInLines.map((line) => (
          <span key={line} className="cell-note mono">
            {line}
          </span>
        ))}
      </td>
      <FiguresCell text={row.vulnerabilities} severe={row.severe.vulnerabilities} />
      <FiguresCell text={row.controls} severe={row.severe.controls} />
      <td>{row.alerts}</td>
      <td>{row.calls}</td>
    </tr>
  );
}

export interface WorkloadsTableProps {
  readonly cluster: string;
  readonly view: WorkloadsView;
}

/**
 * One cluster's workloads, grouped by namespace as `workloadsView` gives them: each group opens with its namespace and
 * how many workloads it lists, then its rows. The table is wider than a phone, so its box scrolls sideways and takes the
 * focus, as the Findings table's does; the box carries the name, so the table inside is not announced twice.
 */
export function WorkloadsTable({ cluster, view }: WorkloadsTableProps) {
  return (
    <div className="table-box" role="region" aria-label={`Workloads of ${cluster}`} tabIndex={0}>
      <table className="table workloads-table">
        <thead>
          <tr>
            <Head name="Workload" />
            <Head name="Kind" />
            {/* Right-aligned over its numbers, which are. */}
            <Head name="Pods" num />
            <Head name="Runs as" />
            <Head name="Policies" />
            {/* Left-aligned, unlike Pods: the lines under each count read from where the count starts. */}
            <Head name="Ways in" />
            <Head name="Vulnerabilities" line="critical · high" />
            <Head name="Failed controls" line="critical · high" />
            <Head name="Alerts" line="last 24 h" />
            <Head name="Calls Kubescape saw" />
          </tr>
        </thead>
        {view.groups.length ? null : (
          <tbody>
            <tr>
              <td colSpan={COLUMNS} className="empty">
                {view.empty}
              </td>
            </tr>
          </tbody>
        )}
        {view.groups.map((g) => (
          <tbody key={g.namespace}>
            <tr className="group-sums">
              <th scope="rowgroup" colSpan={COLUMNS}>
                <span className="mono group-name">{g.namespace} </span>
                <span className="group-note">{g.count}</span>
              </th>
            </tr>
            {g.rows.map((row) => (
              <Row key={row.id} cluster={cluster} row={row} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
