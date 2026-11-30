import { LocalTime } from '@/components/frame/LocalTime';
import { NO_COUNTS_TEXT, type Side } from '@/model/findings';
import { controlRows, failedLine, pathLines, standsOut, type ControlDetail } from '@/model/findings-details';
import { capitalised } from '@/model/format';
import type { ScanDetails } from '@/server/findings-details';
import { DetailNote } from './ContainerFindings';
import { DocLink } from './FindingsState';
import { GRANT_THE_ACCESS_AGAIN } from '@/model/help-links';

/**
 * A control's paths to fix as `pathLines` splits them. When it holds back some, its last line opens them in
 * place, without scripts: those paths are what a person changes.
 */
function PathLines({ paths }: { paths: readonly string[] }) {
  const { shown, held, more } = pathLines(paths);
  return (
    <div className="path-lines">
      {shown.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {more ? (
        <details className="more-paths">
          <summary>{more}</summary>
          <div className="path-lines">
            {held.map((p) => (
              <span key={p}>{p}</span>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/**
 * A table of failed controls. A full scan gives each its name and paths to fix; a summary names neither, so
 * its table has only the two columns it can fill.
 */
function ControlTable({ rows, full }: { rows: readonly ControlDetail[]; full: boolean }) {
  return (
    <div className="detail-scroll">
      <table className={full ? 'table controls-table' : 'table summary-table'}>
        <thead>
          <tr>
            <th scope="col">ID</th>
            {full ? <th scope="col">Name</th> : null}
            <th scope="col">Severity</th>
            {full ? <th scope="col">Paths to fix</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td className="control-id">
                <a className="control-link" href={c.href}>
                  {c.id}
                  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
                    <path d="M5 2.5 H9.5 V7" />
                    <path d="M9.5 2.5 L4 8" />
                  </svg>
                </a>
              </td>
              {full ? <td>{c.name}</td> : null}
              <td className={standsOut(c.severity) ? 'severity open-text' : 'severity'}>{capitalised(c.severity)}</td>
              {full ? (
                <td>
                  <PathLines paths={c.paths} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The critical and high controls at once, the rest behind a disclosure that works without scripts. */
function Controls({ failed, full }: { failed: readonly ControlDetail[]; full: boolean }) {
  const { shown, rest, more } = controlRows(failed);
  // Without this line a scan that failed no control leaves an empty box.
  if (failed.length === 0) return <p className="detail-empty detail-list">No failed controls.</p>;
  return (
    <div className="detail-list">
      {shown.length ? <ControlTable rows={shown} full={full} /> : null}
      {more ? (
        <details className="more-controls">
          <summary className="toggle">
            {more}
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
              <path d="M2.5 4.5 L6 8 L9.5 4.5" />
            </svg>
          </summary>
          <ControlTable rows={rest} full={full} />
        </details>
      ) : null}
    </div>
  );
}

/** What the page shows of the full scan, by what reading it gave. */
function ScanBody({ scan, summary }: { scan: ScanDetails; summary: readonly ControlDetail[] }) {
  switch (scan.kind) {
    case 'read':
      return <Controls failed={scan.failed} full />;
    case 'not-stored':
      return (
        <>
          <Controls failed={summary} full={false} />
          <p className="muted findings-lead">
            Kubescape stores control names and paths to fix only with continuous scanning on: set <code className="mono">capabilities.continuousScan: enable</code> in its chart
            values.
          </p>
        </>
      );
    case 'forbidden':
      return (
        <div className="detail-note">
          <p>netatlas may not read the details of Kubescape&apos;s results here.</p>
          <DocLink href={GRANT_THE_ACCESS_AGAIN}>How to grant the access again</DocLink>
        </div>
      );
    case 'too-large':
      return <DetailNote>Kubescape&apos;s scan of this workload is larger than 8 MiB, so netatlas shows only its counts.</DetailNote>;
    case 'unavailable':
      // The reason may be an answer, such as a 500, so the words do not say that Kubescape did not answer.
      return <DetailNote>netatlas could not get Kubescape&apos;s scan of this workload: {scan.reason}.</DetailNote>;
    case 'unreadable':
      return <DetailNote>netatlas could not read Kubescape&apos;s scan of this workload: {scan.reason}.</DetailNote>;
  }
}

export interface FailedControlsProps {
  /** The workload's configuration side, from the summary. */
  readonly side: Side;
  /** What reading the full scan gave; null while the side has no counts. */
  readonly scan: ScanDetails | null;
  /** The summary's failed controls, listed when the full scan is not stored. */
  readonly summary: readonly ControlDetail[];
}

/** The workload's failed controls: the summary's counts and scan time, then the full scan's list or why it is not shown. */
export function FailedControls({ side, scan, summary }: FailedControlsProps) {
  return (
    <section className="section" aria-labelledby="controls-title">
      <div className="section-head">
        <h2 id="controls-title" className="section-title">
          Failed controls
        </h2>
        {side.kind === 'counts' ? (
          <div className="muted">
            {failedLine(side.counts)} · scanned <LocalTime iso={side.scannedAt} />
          </div>
        ) : null}
      </div>
      {side.kind === 'counts' ? null : <p className="empty">{NO_COUNTS_TEXT[side.kind]}</p>}
      {scan ? <ScanBody scan={scan} summary={summary} /> : null}
    </section>
  );
}
