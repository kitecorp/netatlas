import { Figures, type Figure } from '@/components/frame/Figures';
import { containersScannedNote, type FindingsRow } from '@/model/findings';
import { sideFigure, type ControlDetail } from '@/model/findings-details';
import type { FindingsSnapshot } from '@/model/findings-status';
import { containerLoaded, LOADED_LEGEND, loadedFigure, workloadLoaded, type LoadedSide } from '@/model/loaded';
import type { ManifestDetails, ScanDetails } from '@/server/findings-details';
import type { GrantHint } from '@/server/views';
import { ContainerFindings, type ListSwitches } from './ContainerFindings';
import { FailedControls } from './FailedControls';
import { FindingsState } from './FindingsState';

/**
 * The figures: the own containers' vulnerabilities, with the containers they leave out where some have no
 * result, those in loaded packages or why they are not known, the failed controls, and how many of Istio's
 * containers are listed apart, where it has any.
 */
function RowFigures({ row, loaded }: { row: FindingsRow; loaded: LoadedSide }) {
  const v = sideFigure(row.vulnerabilities), c = sideFigure(row.controls), l = loadedFigure(loaded);
  const scanned = containersScannedNote(row);
  const figures: Figure[] = [
    {
      label: 'Vulnerabilities',
      value: v.value,
      notes: [...(v.list === null ? [] : [{ text: `${v.list}, in its own containers`, severe: v.severe }]), ...(scanned ? [{ text: scanned }] : [])],
    },
    { label: 'Loaded', value: l.value, notes: l.note === null ? [] : [{ text: l.note }] },
    { label: 'Failed controls', value: c.value, notes: c.list === null ? [] : [{ text: c.list }] },
    // A workload outside the mesh has no Istio container, and a 0 would read as a result for ones that do not exist.
    ...(row.istio.length ? [{ label: "Istio's containers", value: String(row.istio.length), notes: [{ text: 'listed apart, not in the totals' }] }] : []),
  ];
  return <Figures figures={figures} />;
}

export interface WorkloadFindingsProps {
  readonly findings: FindingsSnapshot;
  /** How to grant the read rule again, this cluster's way first. */
  readonly hints: readonly GrantHint[];
  /** The workload's findings from the last read; null while none were read. */
  readonly row: FindingsRow | null;
  /** By container name, what reading its image's list gave; a container Kubescape has not scanned has none. */
  readonly manifests: ReadonlyMap<string, ManifestDetails>;
  readonly scan: ScanDetails | null;
  readonly summary: readonly ControlDetail[];
  /** The containers Kubescape still learns from their start, whose loaded counts may still come. */
  readonly learning: ReadonlySet<string>;
  /** How each image's list is shown, and the workload's Findings tab its switches lead back to. */
  readonly show: ListSwitches;
}

/**
 * One workload's findings: its figures and what Loaded means, each of its own containers with its image's list,
 * Istio's containers apart and out of the totals, then its failed controls. Before Kubescape's results are read, the state of Kubescape instead.
 */
export function WorkloadFindings({ findings, hints, row, manifests, scan, summary, learning, show }: WorkloadFindingsProps) {
  const container = (c: FindingsRow['containers'][number]) => (
    <ContainerFindings key={c.container} container={c} loaded={containerLoaded(c, learning.has(c.container))} details={manifests.get(c.container) ?? null} show={show} />
  );
  return (
    <>
      <FindingsState findings={findings} hints={hints} />
      {row ? (
        <>
          <RowFigures row={row} loaded={workloadLoaded(row, learning)} />
          <p className="muted findings-lead">{LOADED_LEGEND}</p>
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
