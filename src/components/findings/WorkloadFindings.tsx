import { containersScannedNote, type FindingsRow } from '@/model/findings';
import { sideFigure, type ControlDetail } from '@/model/findings-details';
import type { FindingsSnapshot } from '@/model/findings-status';
import type { ManifestDetails, ScanDetails } from '@/server/findings-details';
import type { GrantHint } from '@/server/views';
import { ContainerFindings } from './ContainerFindings';
import { FailedControls } from './FailedControls';
import { FindingsState } from './FindingsState';

function Figure({ label, value, note, severe, scanned = null }: { label: string; value: string; note: string | null; severe: boolean; scanned?: string | null }) {
  return (
    <div className="card">
      <span className="card-label">{label}</span>
      <b className="card-value">{value}</b>
      {note ? <span className={severe ? 'card-note open-text' : 'card-note'}>{note}</span> : null}
      {scanned ? <span className="card-note">{scanned}</span> : null}
    </div>
  );
}

/**
 * The figures: the own containers' vulnerabilities, with the containers they leave out where some have no
 * result, the failed controls, and how many of Istio's containers are listed apart, where it has any.
 */
function Figures({ row }: { row: FindingsRow }) {
  const v = sideFigure(row.vulnerabilities), c = sideFigure(row.controls);
  return (
    <div className="cards">
      <Figure label="Vulnerabilities" value={v.value} note={v.list === null ? null : `${v.list}, in its own containers`} severe={v.severe} scanned={containersScannedNote(row)} />
      <Figure label="Failed controls" value={c.value} note={c.list} severe={false} />
      {/* A workload outside the mesh has no Istio container, and a 0 would read as a result for ones that do not exist. */}
      {row.istio.length ? <Figure label="Istio's containers" value={String(row.istio.length)} note="listed apart, not in the totals" severe={false} /> : null}
    </div>
  );
}

export interface WorkloadFindingsProps {
  readonly cluster: string;
  readonly workload: { readonly namespace: string; readonly kind: string; readonly name: string; readonly open: boolean };
  /** Why the workload is open (`openText`); null when it is not. */
  readonly openText: string | null;
  readonly findings: FindingsSnapshot;
  /** How to grant the read rule again, this cluster's way first. */
  readonly hints: readonly GrantHint[];
  /** The workload's findings from the last read; null while none were read. */
  readonly row: FindingsRow | null;
  /** By container name, what reading its image's list gave; a container Kubescape has not scanned has none. */
  readonly manifests: ReadonlyMap<string, ManifestDetails>;
  readonly scan: ScanDetails | null;
  readonly summary: readonly ControlDetail[];
  readonly fixedOnly: boolean;
  /** This page, which the Has a fix and Show all links lead back to. */
  readonly base: string;
}

/**
 * One workload's findings: each of its own containers with its image's list, Istio's containers apart and out
 * of the totals, then its failed controls. Before Kubescape's results are read, the state of Kubescape instead.
 */
export function WorkloadFindings({ cluster, workload: w, openText, findings, hints, row, manifests, scan, summary, fixedOnly, base }: WorkloadFindingsProps) {
  const container = (c: FindingsRow['containers'][number]) => (
    <ContainerFindings key={c.container} container={c} details={manifests.get(c.container) ?? null} fixedOnly={fixedOnly} base={base} />
  );
  return (
    <>
      <div className="workload-head">
        <a className="back-link" href={`/findings/${encodeURIComponent(cluster)}`}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
            <path d="M7.5 2.5 L4 6 L7.5 9.5" />
          </svg>
          All workloads in {cluster}
        </a>
        <div className="workload-line">
          namespace {w.namespace} · {w.kind}
        </div>
        <div className="workload-title-row">
          {/* The header's Findings is the page's one h1; the workload's name heads this part of it. */}
          <h2 className="workload-title">{w.name}</h2>
          {w.open ? <span className="badge-open">open</span> : null}
        </div>
        {openText ? <p className="muted workload-open">{openText}</p> : null}
      </div>
      <FindingsState findings={findings} hints={hints} />
      {row ? (
        <>
          <Figures row={row} />
          {row.containers.length ? (
            <section className="section" aria-labelledby="containers-title">
              <h2 id="containers-title" className="section-title">
                Containers
              </h2>
              <div className="container-list">{row.containers.map(container)}</div>
            </section>
          ) : null}
          {row.istio.length ? (
            <section className="section" aria-labelledby="istio-title">
              <h2 id="istio-title" className="section-title">
                Istio&apos;s containers
              </h2>
              <p className="muted findings-lead">
                Not added to the workload&apos;s totals: Kubescape deletes their results every 6 hours until its next scan, and the sidecar image is the mesh&apos;s to upgrade, the same in
                every workload.
              </p>
              <div className="container-list container-list-istio">{row.istio.map(container)}</div>
            </section>
          ) : null}
          <FailedControls side={row.controls} scan={scan} summary={summary} />
        </>
      ) : null}
    </>
  );
}
