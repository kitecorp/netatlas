import Link from 'next/link';
import type { ReactNode } from 'react';
import { setUpAgainPath } from '@/model/add-cluster';
import type { FindingsCells } from '@/model/findings';
import { count } from '@/model/format';
import { CANNOT_READ, emptyTableText, NO_ENFORCER, policyCountText, type OverviewRow } from '@/model/overview';
import { RemoveCluster, RemovedClusters } from '../clusters/RemoveCluster';
import { Age } from '../frame/Age';
import { LocalTime } from '../frame/LocalTime';

/** A cluster added on the page: whether its setup note asks for it to be set up again. */
export interface AddedCluster {
  readonly setUpAgain: boolean;
}

/** The clusters added on the page, by name; the values list every other one, and those are removed there. */
export type AddedClusters = ReadonlyMap<string, AddedCluster>;

const mapHref = (name: string) => `/map/${encodeURIComponent(name)}`;

/**
 * The last cell of a row while any cluster was added on the page: what can be done with this one from here. Each control
 * names its cluster to a screen reader, which reaches it with no row header to say whose it is; what it shows stays short,
 * beside the cluster's name. Each name starts with the words shown, so a person using speech input reaches the control by
 * saying them.
 */
function ActionsCell({ name, added }: { name: string; added: AddedCluster | undefined }) {
  if (added === undefined) return <td />;
  return (
    <td>
      <div className="actions row-actions">
        {added.setUpAgain ? (
          <a className="button button-link" href={setUpAgainPath(name)} aria-label={`Set it up again: ${name}`}>
            Set it up again
          </a>
        ) : null}
        <RemoveCluster cluster={name} />
      </div>
    </td>
  );
}

function NameCell({ name }: { name: string }) {
  return (
    <td className="name">
      <a href={mapHref(name)}>{name}</a>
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

/** One cluster's row; `actions` is its last cell, absent while no cluster was added on the page. */
function Row({ row, renderedAt, actions }: { row: OverviewRow; renderedAt: string; actions: ReactNode }) {
  const age = (style: 'short' | 'long') => (row.kind === 'connecting' || row.dataAt === null ? null : <Age at={row.dataAt.toISOString()} renderedAt={renderedAt} style={style} />);
  switch (row.kind) {
    case 'connecting':
      return (
        <tr>
          <NameCell name={row.name} />
          <td colSpan={8} className="muted">
            Connecting
          </td>
          <td />
          {actions}
        </tr>
      );
    case 'unreachable':
      return (
        <tr className="row-down">
          <NameCell name={row.name} />
          <td colSpan={8}>
            Unreachable since <LocalTime iso={row.since.toISOString()} />: {row.reason}. {lastData(row, age)}
          </td>
          <td className="age">{age('short')}</td>
          {actions}
        </tr>
      );
    case 'reachable':
      return (
        <tr>
          <NameCell name={row.name} />
          <td>{row.kubernetes}</td>
          <td className="num">{row.workloads ?? CANNOT_READ}</td>
          <td className="num">{policyCountText(row.policies, 'cell')}</td>
          <td className={row.open ? 'num open-text' : 'num'}>{row.open ?? CANNOT_READ}</td>
          <td className={row.enforcer === NO_ENFORCER ? 'warn-text' : undefined}>{row.enforcer}</td>
          <td className={row.istio === 'none' || row.istio === CANNOT_READ ? 'muted' : undefined}>{row.istio}</td>
          <Findings cells={row.findings} />
          {/* A reader starting again holds old data, which never reads as just updated. */}
          <td className="muted age">{row.reading ? <>reading, data from {age('short')}</> : age('short')}</td>
          {actions}
        </tr>
      );
  }
}

/**
 * One row per cluster; a name opens the cluster's map. While any cluster was added on the page, a last column holds
 * Remove for each of those, and Set it up again where its setup note asks for it; an install that only lists clusters
 * in values shows the table as before. What a removal left shows above the table. `addCluster` puts the link to the
 * form at the end of the heading's line, outside the heading, so the section stays named Clusters: the overview shows
 * it whenever its first screen does not ask to add a cluster, so the page always has exactly one way to the form.
 * `query` is the overview's search, which decides what an empty table says.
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
  const withActions = added.size > 0;
  return (
    <RemovedClusters>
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
                {withActions ? (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((r) => <Row key={r.name} row={r} renderedAt={renderedAt} actions={withActions ? <ActionsCell name={r.name} added={added.get(r.name)} /> : null} />)
              ) : (
                <tr>
                  <td colSpan={withActions ? 11 : 10} className="empty">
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
