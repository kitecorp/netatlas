import { CellLines, CellNotes } from '@/components/exposure/ExposureTable';
import { BY_ADDRESS_ONLY, waysInTabLabel, waysInTabLead, type WaysInTab as WaysInTabModel } from '@/model/exposure-page';
import type { WayInLine } from '@/model/exposure-types';

/**
 * A line's row header: its host and path, or that the way leads here by its address alone, then `, maybe` where
 * netatlas is not sure the line leads to this workload; why is in the way's notes under Through.
 */
function LineName({ line }: { line: WayInLine }) {
  return (
    <>
      {line.host === null ? <span className="muted">{BY_ADDRESS_ONLY}</span> : <span className="mono line-host">{line.host}</span>}
      {line.sure ? null : ', maybe'}
    </>
  );
}

/**
 * A workload's Ways in tab: the lead, what netatlas could not read, since it may hide a way in, then one row per host and
 * path that leads to the workload, with the cells of the way it goes through as the Exposure page writes them and that
 * way's notes under its name; or, with none, why none is listed. The Address and Ports cells are the line's own, those
 * of the server, listener or TLS host it is on: the Exposure page lists every one of the way. A way with several lines
 * repeats its other cells and notes on each, so every row reads whole on its own. The table is wider than a phone, so its box scrolls sideways and takes the
 * focus, as the Workloads table's does.
 */
export function WaysInTab({ name, cluster, tab }: { name: string; cluster: string; tab: WaysInTabModel }) {
  return (
    <>
      <p className="muted findings-lead">{waysInTabLead(name, cluster)}</p>
      {tab.notes.map((n) => (
        <p key={n} className="banner">
          {n}
        </p>
      ))}
      {tab.lines.length ? (
        <div className="table-box" role="region" aria-label={waysInTabLabel(name)} tabIndex={0}>
          <table className="table ways-in-table">
            <thead>
              <tr>
                <th scope="col">Host and path</th>
                <th scope="col">Address</th>
                <th scope="col">Ports</th>
                <th scope="col">Through</th>
                <th scope="col">Who may connect</th>
              </tr>
            </thead>
            <tbody>
              {tab.lines.map((line) => (
                // A way gives one line per host and path, and at most one with no host, so the two make a unique key.
                <tr key={`${line.way.id} ${line.host ?? ''}`}>
                  {/* The line heads its row, so a screen reader names it with each cell it reads. */}
                  <th scope="row">
                    <LineName line={line} />
                  </th>
                  <td>
                    <CellLines lines={line.address} />
                  </td>
                  <td>
                    <CellLines lines={line.ports} />
                  </td>
                  <td>
                    {/* Only the way is monospaced: a note under it reads as the notes of the other cells do. */}
                    <span className="mono">{line.way.object}</span>
                    <CellNotes notes={line.way.notes} />
                  </td>
                  <td>
                    <CellLines lines={line.way.from} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">{tab.empty}</p>
      )}
    </>
  );
}
