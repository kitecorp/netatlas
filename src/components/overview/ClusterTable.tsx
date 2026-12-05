import Link from 'next/link';
import type { ReactNode } from 'react';
import { setUpAgainLink, setUpAgainPath } from '@/model/add-cluster';
import type { FindingsCells } from '@/model/findings';
import { count } from '@/model/format';
import { CANNOT_READ, emptyTableText, NO_ENFORCER, policyCountText, type OverviewRow } from '@/model/overview';
import { serverSettings } from '@/server/settings';
import { RemoveCluster, RemovedClusters } from '../clusters/RemoveCluster';
import { Age } from '../frame/Age';
import { LocalTime } from '../frame/LocalTime';

/** A cluster added on the page, or a values entry with login type added waiting to be added there: the actions addedActions offers on it. */
export interface AddedCluster {
  readonly setUpAgain: boolean;
  readonly addOnPage: boolean;
  readonly remove: boolean;
}

/** The clusters added on the page, and the values entries waiting to be, by name; the values list every other one, and those are changed there. */
export type AddedClusters = ReadonlyMap<string, AddedCluster>;

const mapHref = (name: string) => `/map/${encodeURIComponent(name)}`;

/**
 * What can be done with a cluster from here, under its name: beside the ten columns of data, a column of their own makes
 * the table wider than its box at a laptop's width. Each control names its cluster to a screen reader, which reaches it
 * with no row header to say whose it is; what it shows stays short, under the cluster's name. Each name starts with the
 * words shown, so a person using speech input reaches the control by saying them.
 */
function RowActions({ name, added }: { name: string; added: AddedCluster }) {
  // The Alerts page offers the same button where the role may not read the node agent's log, so its words come from one place.
  const again = added.setUpAgain ? setUpAgainLink(name) : undefined;
  return (
    <div className="actions row-actions">
      {added.addOnPage ? (
        <a className="button button-link" href={setUpAgainPath(name)} aria-label={`Add it on the page: ${name}`}>
          Add it
        </a>
      ) : null}
      {again ? (
        <a className="button button-link" href={again.href} aria-label={again.label}>
          {again.text}
        </a>
      ) : null}
      {added.remove ? <RemoveCluster cluster={name} /> : null}
    </div>
  );
}

/** A row's first cell: the link to the cluster's map and, for a cluster added on the page or waiting to be, its actions. */
function NameCell({ name, added }: { name: string; added: AddedCluster | undefined }) {
  return (
    <td className="name">
      <a href={mapHref(name)}>{name}</a>
      {added === undefined ? null : <RowActions name={name} added={added} />}
    </td>
  );
}

/** What an unreachable cluster still shows: its last counts, marked with their age, or that nothing was ever read. */
function lastData(row: Extract<OverviewRow, { kind: 'unreachable' }>, age: (style: 'short' | 'long') => ReactNode): ReactNode {
  if (row.dataAt === null || row.policies === null) return 'No data yet.';
  const counts = [...(row.workloads === null ? [] : [count(row.workloads, 'workload', 'workloads')]), policyCountText(row.policies, 'sentence')].join(', ');
  return (
    <>
      Showing data from {age('long')}: {counts}.
    </>
  );
}

/** The two findings cells: each side's `critical · high`, or one cell across both that says why there are none. */
function Findings({ cells }: { cells: FindingsCells }) {
  return cells.kind === 'state' ? (
    <td colSpan={2} className="num muted">
      {cells.text}
    </td>
  ) : (
    <>
      <td className="num figures">{cells.vulnerabilities}</td>
      <td className="num figures">{cells.controls}</td>
    </>
  );
}

/** One cluster's row; `added` holds its actions, absent where it has none: a cluster the values list with another login. */
function Row({ row, renderedAt, added }: { row: OverviewRow; renderedAt: string; added: AddedCluster | undefined }) {
  const age = (style: 'short' | 'long') => (row.kind === 'connecting' || row.dataAt === null ? null : <Age at={row.dataAt.toISOString()} renderedAt={renderedAt} style={style} />);
  switch (row.kind) {
    case 'connecting':
      return (
        <tr>
          <NameCell name={row.name} added={added} />
          <td colSpan={8} className="muted">
            Connecting
          </td>
          <td />
        </tr>
      );
    case 'unreachable':
      return (
        <tr className="row-down">
          <NameCell name={row.name} added={added} />
          <td colSpan={8}>
            Unreachable since <LocalTime iso={row.since.toISOString()} />: {row.reason}. {lastData(row, age)}
          </td>
          <td className="age">{age('short')}</td>
        </tr>
      );
    case 'reachable':
      return (
        <tr>
          <NameCell name={row.name} added={added} />
          <td>{row.kubernetes}</td>
          <td className="num">{row.workloads ?? CANNOT_READ}</td>
          <td className="num">{policyCountText(row.policies, 'cell')}</td>
          <td className={row.open ? 'num open-text' : 'num'}>{row.open ?? CANNOT_READ}</td>
          <td className={row.enforcer === NO_ENFORCER ? 'warn-text' : undefined}>{row.enforcer}</td>
          <td className={row.istio === 'none' || row.istio === CANNOT_READ ? 'muted' : undefined}>{row.istio}</td>
          <Findings cells={row.findings} />
          {/* A reader starting again holds old data, which never reads as just updated. */}
          <td className="muted age">{row.reading ? <>reading, data from {age('short')}</> : age('short')}</td>
        </tr>
      );
  }
}

/**
 * One row per cluster; a name opens the cluster's map. Under the name of each cluster added on the page sits Remove, and
 * Set it up again where its setup note or renewal note asks for it; under the name of each one waiting to be added sits
 * Add it. A cluster the values list with another login shows only its name. What a removal left shows above the table.
 * `addCluster` puts the link to the form at the end of the heading's line, outside the heading, so the section stays
 * named Clusters: the overview shows it whenever its first screen does not ask to add a cluster, so the page has exactly
 * one way to the form.
 * To a person not in login.proxy.writers the overview passes no added clusters and `addCluster` false, so this table
 * shows no link and no actions, as for an install that only lists clusters in values: the server would refuse each of
 * them. `query` is the overview's search, which decides what an empty table says.
 */
export function ClusterTable({
  rows,
  renderedAt,
  added,
  addCluster,
  query,
}: {
  rows: readonly OverviewRow[];
  renderedAt: string;
  added: AddedClusters;
  addCluster: boolean;
  query: string;
}) {
  return (
    <RemovedClusters kubescapeNamespace={serverSettings().kubescapeNamespace}>
      <section className="section" aria-labelledby="clusters-title">
        <div className="section-head">
          <h2 className="section-title" id="clusters-title">
            Clusters
          </h2>
          {addCluster ? (
            <Link className="button button-link" href="/clusters/add">
              Add cluster
            </Link>
          ) : null}
        </div>
        <div className="table-box">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Cluster</th>
                <th scope="col">Kubernetes</th>
                <th scope="col" className="num">
                  Workloads
                </th>
                <th scope="col" className="num">
                  Policies
                </th>
                <th scope="col" className="num">
                  Open
                </th>
                <th scope="col">Policies enforced by</th>
                <th scope="col">Istio</th>
                <th scope="col" className="num">
                  Vulnerabilities in workloads<span className="th-line">critical · high</span>
                </th>
                <th scope="col" className="num">
                  Failed controls in workloads<span className="th-line">critical · high</span>
                </th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((r) => <Row key={r.name} row={r} renderedAt={renderedAt} added={added.get(r.name)} />)
              ) : (
                <tr>
                  <td colSpan={10} className="empty">
                    {emptyTableText(query)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </RemovedClusters>
  );
}
