import { LocalTime } from '@/components/frame/LocalTime';
import { containersScanned, NO_COUNTS_TEXT, type FindingsRow, type NamespaceGroup, type Side } from '@/model/findings';
import { count } from '@/model/format';
import { standsOut } from '@/model/findings-details';
import { SEVERITIES, type Counts } from '@/model/kubescape';
import { groupLoadedCell, LOADED_LEGEND, loadedCell, loadedNotes, type LoadedSide } from '@/model/loaded';
import { findingsTabHref } from '@/model/workloads-page';

const SEVERITY_HEADS = ['Critical', 'High', 'Medium', 'Low'] as const;

/** The columns of the workloads' table: three that name the workload, five per side, and Loaded. */
const COLUMNS = 14;

/** The four counts of a side, the first of them opening the side's columns. */
export function CountCells({ counts }: { counts: Counts }) {
  return SEVERITIES.map((s, i) => (
    <td key={s} className={['num', counts[s] > 0 && standsOut(s) ? 'num-severe' : '', i === 0 ? 'side-start' : ''].filter(Boolean).join(' ')}>
      {counts[s]}
    </td>
  ));
}

/** A side as its cells show it: counts with their scan time, or the word that says why it has none. */
type ShownSide = Side | { readonly kind: 'word'; readonly text: string };

/**
 * A workload's side: its counts and scan time, or one cell saying why it has none. `scanned` says how many of
 * its containers the counts add up, where some have no result.
 */
function SideCells({ side, scanned = null }: { side: ShownSide; scanned?: string | null }) {
  if (side.kind !== 'counts') {
    return (
      <td colSpan={5} className="side-start muted">
        {side.kind === 'word' ? side.text : NO_COUNTS_TEXT[side.kind]}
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

/**
 * The vulnerabilities a row shows: every package's, or with Only in loaded packages its Loaded side's, read from the
 * same scan, so the scan time stays the vulnerabilities'. A row without loaded counts shows the Loaded side's word.
 */
function shownVulnerabilities(row: FindingsRow, side: LoadedSide | undefined, only: boolean): ShownSide {
  if (!only) return row.vulnerabilities;
  if (side?.kind === 'counts' && row.vulnerabilities.kind === 'counts') return { kind: 'counts', counts: side.counts, scannedAt: row.vulnerabilities.scannedAt };
  return { kind: 'word', text: side ? loadedCell(side) : '' };
}

/**
 * A group's sums of a side, with an empty scan cell, or one cell when none of its rows has counts there: `none`, what
 * that cell says, or nothing where no word is true of every row, as for loaded counts that are not known.
 */
function GroupSideCells({ counts, none }: { counts: Counts | null; none: string }) {
  if (!counts) {
    return (
      <td colSpan={5} className="side-start muted">
        {none}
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

/** A Loaded cell: `critical · high`, or the state's short word, whose reason is said once under the table. */
function LoadedCell({ text, counted }: { text: string; counted: boolean }) {
  return <td className={counted ? 'side-start loaded-cell' : 'side-start loaded-cell muted'}>{text}</td>;
}

function WorkloadRow({ cluster, row, side, only }: { cluster: string; row: FindingsRow; side: LoadedSide | undefined; only: boolean }) {
  return (
    <tr>
      {/* The name heads its row, so a screen reader names the workload with each count it reads. Its link keeps Only in
          loaded packages, so the workload's own lists open as the table showed it. */}
      <th scope="row" className="name row-name">
        <a href={findingsTabHref(cluster, row, only)}>{row.name}</a>
      </th>
      <td>{row.kind}</td>
      <td>{row.open ? <span className="badge-open">open</span> : null}</td>
      <SideCells side={shownVulnerabilities(row, side, only)} scanned={containersScanned(row)} />
      <LoadedCell text={side ? loadedCell(side) : ''} counted={side?.kind === 'counts'} />
      <SideCells side={row.controls} />
    </tr>
  );
}

export interface FindingsTableProps {
  readonly cluster: string;
  readonly groups: readonly NamespaceGroup[];
  /** Each workload's Loaded side, by its id (`loadedSides`). */
  readonly loaded: ReadonlyMap<string, LoadedSide>;
  /** Only in loaded packages: the Vulnerabilities columns show the Loaded side's counts. */
  readonly only: boolean;
  /** What the table says when it lists no row (`noWorkloadText`). */
  readonly empty: string;
}

/**
 * A cluster's workloads with their findings, grouped by namespace as `findingsGroups` gives them: each group
 * opens with its sums, then its rows. The table is wider than a phone, so its box scrolls sideways and takes
 * the focus, as the Outbound table's does. The box carries the name, which a screen reader says when the focus
 * reaches it; named again, the table inside would be announced twice. Under it, what Loaded means, and the reason
 * for each unknown Loaded state the listed rows show, said once rather than in every cell.
 */
export function FindingsTable({ cluster, groups, loaded, only, empty }: FindingsTableProps) {
  const notes = loadedNotes(groups.flatMap((g) => g.rows.flatMap((row) => loaded.get(row.id) ?? [])));
  return (
    <>
      <div className="table-box" role="region" aria-label={`Findings of ${cluster}`} tabIndex={0}>
        <table className="table findings-table">
          <thead>
            <FindingsHead lead={['Workload', 'Kind', 'Open']} loaded={{ only }} />
          </thead>
          {groups.length ? null : (
            <tbody>
              <tr>
                <td colSpan={COLUMNS} className="empty">
                  {empty}
                </td>
              </tr>
            </tbody>
          )}
          {groups.map((g) => (
            <tbody key={g.namespace}>
              <tr className="group-sums">
                <th scope="rowgroup" colSpan={2}>
                  <span className="mono group-name">{g.namespace} </span>
                  <span className="group-note">{count(g.workloads, 'workload', 'workloads')}, total</span>
                </th>
                <td className={g.open > 0 ? 'open-text group-open' : 'muted group-open'}>{g.open} open</td>
                {only ? <GroupSideCells counts={g.loaded?.counts ?? null} none="" /> : <GroupSideCells counts={g.vulnerabilities} none="none scanned" />}
                <LoadedCell text={groupLoadedCell(g.loaded)} counted={g.loaded !== null} />
                <GroupSideCells counts={g.controls} none="none scanned" />
              </tr>
              {g.rows.map((row) => (
                <WorkloadRow key={row.id} cluster={cluster} row={row} side={loaded.get(row.id)} only={only} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="muted findings-lead">{LOADED_LEGEND}</p>
      {notes.map((note) => (
        <p key={note} className="muted findings-lead">
          {note}
        </p>
      ))}
    </>
  );
}

/**
 * The head of a findings table: the leading columns over both rows, then each side's four severities and scan time.
 * `loaded` adds the Loaded column after the first side, and with `only` says over that side that its counts are the
 * loaded packages' alone.
 */
export function FindingsHead({
  lead,
  sides = ['Vulnerabilities', 'Failed controls'],
  loaded,
}: {
  lead: readonly string[];
  sides?: readonly string[];
  loaded?: { readonly only: boolean };
}) {
  return (
    <>
      <tr>
        {lead.map((l) => (
          <th key={l} scope="col" rowSpan={2}>
            {l}
          </th>
        ))}
        {sides.flatMap((s, i) => [
          <th key={s} scope="colgroup" colSpan={5} className="side-start side-group">
            {s}
            {loaded?.only && i === 0 ? <span className="th-line">only in loaded packages</span> : null}
          </th>,
          ...(loaded && i === 0
            ? [
                <th key="Loaded" scope="col" rowSpan={2} className="side-start">
                  Loaded<span className="th-line">critical · high</span>
                </th>,
              ]
            : []),
        ])}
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
