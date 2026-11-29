import { LocalTime } from '@/components/frame/LocalTime';
import { containersScanned, NO_COUNTS_TEXT, workloadFindingsHref, type FindingsRow, type NamespaceGroup, type Side } from '@/model/findings';
import { count } from '@/model/format';
import { standsOut } from '@/model/findings-details';
import { SEVERITIES, type Counts } from '@/model/kubescape';

const SEVERITY_HEADS = ['Critical', 'High', 'Medium', 'Low'] as const;

/** The four counts of a side, the first of them opening the side's columns. */
export function CountCells({ counts }: { counts: Counts }) {
  return SEVERITIES.map((s, i) => (
    <td key={s} className={['num', counts[s] > 0 && standsOut(s) ? 'num-severe' : '', i === 0 ? 'side-start' : ''].filter(Boolean).join(' ')}>
      {counts[s]}
    </td>
  ));
}

/**
 * A workload's side: its counts and scan time, or one cell saying why it has none. `scanned` says how many of
 * its containers the counts add up, where some have no result.
 */
function SideCells({ side, scanned = null }: { side: Side; scanned?: string | null }) {
  if (side.kind !== 'counts') {
    return (
      <td colSpan={5} className="side-start muted">
        {NO_COUNTS_TEXT[side.kind]}
      </td>
    );
  }
  return (
    <>
      <CountCells counts={side.counts} />
      <td className="age muted">
        <LocalTime iso={side.scannedAt} />
        {scanned ? <span className="scan-note">{scanned}</span> : null}
      </td>
    </>
  );
}

/** A group's sums of a side, with an empty scan cell, or one cell when no row of it was scanned. */
function GroupSideCells({ counts }: { counts: Counts | null }) {
  if (!counts) {
    return (
      <td colSpan={5} className="side-start muted">
        none scanned
      </td>
    );
  }
  return (
    <>
      <CountCells counts={counts} />
      <td />
    </>
  );
}

function WorkloadRow({ cluster, row }: { cluster: string; row: FindingsRow }) {
  return (
    <tr>
      {/* The name heads its row, so a screen reader names the workload with each count it reads. */}
      <th scope="row" className="name findings-name">
        <a href={workloadFindingsHref(cluster, row)}>{row.name}</a>
      </th>
      <td>{row.kind}</td>
      <td>{row.open ? <span className="badge-open">open</span> : null}</td>
      <SideCells side={row.vulnerabilities} scanned={containersScanned(row)} />
      <SideCells side={row.controls} />
    </tr>
  );
}

export interface FindingsTableProps {
  readonly cluster: string;
  readonly groups: readonly NamespaceGroup[];
  /** What the table says when it lists no row (`noWorkloadText`). */
  readonly empty: string;
}

/**
 * A cluster's workloads with their findings, grouped by namespace as `findingsGroups` gives them: each group
 * opens with its sums, then its rows. The table is wider than a phone, so its box scrolls sideways and takes
 * the focus, as the Outbound table's does. The box carries the name, which a screen reader says when the focus
 * reaches it; named again, the table inside would be announced twice.
 */
export function FindingsTable({ cluster, groups, empty }: FindingsTableProps) {
  return (
    <div className="table-box" role="region" aria-label={`Findings of ${cluster}`} tabIndex={0}>
      <table className="table findings-table">
        <thead>
          <FindingsHead lead={['Workload', 'Kind', 'Open']} />
        </thead>
        {groups.length ? null : (
          <tbody>
            <tr>
              <td colSpan={13} className="empty">
                {empty}
              </td>
            </tr>
          </tbody>
        )}
        {groups.map((g) => (
          <tbody key={g.namespace}>
            <tr className="group-sums">
              <th scope="rowgroup" colSpan={2}>
                <span className="mono">{g.namespace}</span>
                <span className="group-note">{count(g.workloads, 'workload', 'workloads')}, total</span>
              </th>
              <td className={g.open > 0 ? 'open-text group-open' : 'muted group-open'}>{g.open} open</td>
              <GroupSideCells counts={g.vulnerabilities} />
              <GroupSideCells counts={g.controls} />
            </tr>
            {g.rows.map((row) => (
              <WorkloadRow key={row.id} cluster={cluster} row={row} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** The head of a findings table: the leading columns over both rows, then each side's four severities and scan time. */
export function FindingsHead({ lead, sides = ['Vulnerabilities', 'Failed controls'] }: { lead: readonly string[]; sides?: readonly string[] }) {
  return (
    <>
      <tr>
        {lead.map((l) => (
          <th key={l} scope="col" rowSpan={2}>
            {l}
          </th>
        ))}
        {sides.map((s) => (
          <th key={s} scope="colgroup" colSpan={5} className="side-start side-group">
            {s}
          </th>
        ))}
      </tr>
      <tr>
        {sides.flatMap((s) => [
          ...SEVERITY_HEADS.map((h, i) => (
            <th key={`${s} ${h}`} scope="col" className={i === 0 ? 'num side-start' : 'num'}>
              {h}
            </th>
          )),
          <th key={`${s} Scanned`} scope="col">
            Scanned
          </th>,
        ])}
      </tr>
    </>
  );
}

