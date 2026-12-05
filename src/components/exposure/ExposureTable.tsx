import type { WayIn } from '@/model/exposure-types';
import { exposureTableLabel, type BehindCell, type ExposureRow, type ExposureView } from '@/model/exposure-page';

/** The table's columns; a kind's row and the empty line span them all. */
const COLUMNS = 7;

/** A cell's values, one per line: one value as plain text, several one under the other, none as an empty cell. */
export function CellLines({ lines }: { lines: readonly string[] }) {
  const [first] = lines;
  if (lines.length < 2) return first === undefined ? null : <>{first}</>;
  return (
    <ul className="cell-lines">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** A note on a way in, each on its own line under what it is about. */
export function CellNotes({ notes }: { notes: readonly string[] }) {
  return notes.map((n) => (
    <span key={n} className="cell-note">
      {n}
    </span>
  ));
}

/**
 * The cells after a way in's name, the same on the Exposure page and on a workload's Ways in tab: where it is reached,
 * on which ports, for which hosts and paths, and from where. `rows` is how many table rows they span, one per workload
 * behind the way on the Exposure page.
 */
export function WayCells({ way, rows }: { way: WayIn; rows?: number }) {
  return (
    <>
      <td rowSpan={rows}>
        <CellLines lines={way.address} />
      </td>
      <td rowSpan={rows}>
        <CellLines lines={way.ports} />
      </td>
      <td className="mono" rowSpan={rows}>
        <CellLines lines={way.hosts} />
      </td>
      <td rowSpan={rows}>
        <CellLines lines={way.from} />
      </td>
    </>
  );
}

/** Behind it: each workload as a link to its Ways in tab, then what netatlas notes about where the way leads. */
function BehindCellLines({ behind, notes }: { behind: readonly BehindCell[]; notes: readonly string[] }) {
  return (
    <>
      {behind.length ? (
        <ul className="cell-lines">
          {behind.map((b) => (
            <li key={b.href}>
              <a className="mono" href={b.href}>
                {b.text}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <CellNotes notes={notes} />
    </>
  );
}

/** Marks: the line of each workload in its row, with the open badge and its vulnerabilities as the Workloads list shows them. */
function MarksLines({ behind }: { behind: readonly BehindCell[] }) {
  if (!behind.length) return null;
  return (
    <ul className="cell-lines">
      {behind.map((b) => (
        <li key={b.href} className="marks">
          {b.open ? (
            <>
              <span className="badge-open">open</span>{' '}
            </>
          ) : null}
          {b.vulnerabilities}
        </li>
      ))}
    </ul>
  );
}

/**
 * One way in. With several workloads behind it, each workload has a table row of its own with its mark beside it, and
 * the way's cells span those rows: two lists side by side, matched only by order, drift apart as soon as one name wraps,
 * and a screen reader would hear the marks with no workload named. The way's notes then take a last row of their own
 * under Behind it and Marks: under the last workload they would read as being about that workload alone. With one
 * workload or none, the way is one row and its notes close its Behind it cell.
 */
function Rows({ row, groupEnd }: { row: ExposureRow; groupEnd: boolean }) {
  const { way, behind } = row;
  const parts = behind.length > 1 ? behind.map((b) => [b]) : [behind];
  const notesRow = parts.length > 1 && way.notes.length > 0;
  const count = parts.length + (notesRow ? 1 : 0);
  const span = count > 1 ? count : undefined;
  // A row before the way's last has no line under its own cells. The first row holds the spanned cells, whose line
  // closes the whole way, and goes like a last row's under the last way of its kind. A later row starts at Behind it,
  // which then pads as a middle cell, not as the row's first.
  const classesOf = (i: number, extra = ''): string | undefined =>
    [span && i < count - 1 ? 'way-part' : '', i > 0 ? 'way-more' : '', span && i === 0 && groupEnd ? 'group-end' : '', extra].filter(Boolean).join(' ') || undefined;
  const workloadRows = parts.map((part, i) => (
    // The rows of one way share its id; a later row adds its workload's link, which is unique behind one way.
    <tr key={i === 0 ? way.id : `${way.id} ${part[0]?.href ?? ''}`} className={classesOf(i)}>
      {i === 0 ? (
        <>
          {/* The way's name heads its rows, so a screen reader names the way with each cell it reads. */}
          <th scope="row" className="row-name" rowSpan={span}>
            <span className="mono">{way.object}</span>
          </th>
          <WayCells way={way} rows={span} />
        </>
      ) : null}
      <td>
        <BehindCellLines behind={part} notes={!notesRow && i === parts.length - 1 ? way.notes : []} />
      </td>
      <td>
        <MarksLines behind={part} />
      </td>
    </tr>
  ));
  if (!notesRow) return workloadRows;
  return [
    ...workloadRows,
    <tr key={`${way.id} notes`} className={classesOf(parts.length, 'way-notes')}>
      <td colSpan={2}>
        <CellNotes notes={way.notes} />
      </td>
    </tr>,
  ];
}

export interface ExposureTableProps {
  readonly cluster: string;
  readonly view: ExposureView;
}

/**
 * One cluster's ways in, grouped by kind as `exposureView` gives them: each group opens with its kind and how many ways
 * it lists, then its rows. The table is wider than a phone, so its box scrolls sideways and takes the focus, as the
 * Workloads table's does; the box carries the name, so the table inside is not announced twice.
 */
export function ExposureTable({ cluster, view }: ExposureTableProps) {
  return (
    <div className="table-box" role="region" aria-label={exposureTableLabel(cluster)} tabIndex={0}>
      <table className="table exposure-table">
        <thead>
          <tr>
            <th scope="col">Way in</th>
            <th scope="col">Address</th>
            <th scope="col">Ports</th>
            <th scope="col">Hosts and paths</th>
            <th scope="col">Who may connect</th>
            <th scope="col">Behind it</th>
            <th scope="col">
              Marks
              <span className="th-line">critical · high</span>
            </th>
          </tr>
        </thead>
        {view.empty === null ? null : (
          <tbody>
            <tr>
              <td colSpan={COLUMNS} className="empty">
                {view.empty}
              </td>
            </tr>
          </tbody>
        )}
        {view.groups.map((g) => (
          <tbody key={g.kind}>
            <tr className="group-sums">
              <th scope="rowgroup" colSpan={COLUMNS}>
                {/* The label ends with a space, so the row is read `Ingress 1` rather than `Ingress1`. */}
                {`${g.label} `}
                <span className="group-note">{g.count}</span>
              </th>
            </tr>
            {g.rows.map((r, i) => (
              <Rows key={r.way.id} row={r} groupEnd={i === g.rows.length - 1} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
