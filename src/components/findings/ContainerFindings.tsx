import { Fragment, type ReactNode } from 'react';
import { LocalTime } from '@/components/frame/LocalTime';
import { NO_COUNTS_TEXT, type ContainerFindings as Container } from '@/model/findings';
import { fixText, GRADES, matchRows, standsOut, type Match } from '@/model/findings-details';
import { capitalised } from '@/model/format';
import type { Counts } from '@/model/kubescape';
import type { ManifestDetails } from '@/server/findings-details';
import { DocLink } from './FindingsState';
import { GRANT_THE_ACCESS_AGAIN } from '@/model/help-links';

/** `0 critical 9 high 3 medium 0 low 0 other`, every grade named, a zero too. */
function CountsLine({ counts }: { counts: Counts }) {
  return (
    <p className="counts-line">
      {GRADES.map((g, i) => (
        <Fragment key={g}>
          {i ? ' ' : null}
          <span>
            <b className={counts[g] > 0 && standsOut(g) ? 'open-text' : undefined}>{counts[g]}</b> <span className="muted">{g}</span>
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** A box saying why an image's list is not shown, under the counts that are. */
export function DetailNote({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="detail-note">
      {title ? <h4 className="detail-note-title">{title}</h4> : null}
      <p>{children}</p>
    </div>
  );
}

/** An image's matches, all or only those with a fix, with the link that switches between the two. */
function MatchTable({ matches, fixedOnly, base }: { matches: readonly Match[]; fixedOnly: boolean; base: string }) {
  const { rows, line } = matchRows(matches, fixedOnly);
  return (
    <div className="detail-list">
      <div className="detail-bar">
        {fixedOnly ? (
          <a className="toggle toggle-on" href={base}>
            Show all
          </a>
        ) : (
          <a className="toggle" href={`${base}?fixed=1`}>
            Has a fix
          </a>
        )}
        <span className="muted">{line}</span>
      </div>
      <div className="detail-scroll">
        <table className="table detail-table">
          <thead>
            <tr>
              <th scope="col">CVE</th>
              <th scope="col">Severity</th>
              <th scope="col">Package</th>
              <th scope="col">Version</th>
              <th scope="col">Fixed in</th>
            </tr>
          </thead>
          <tbody className="mono">
            {rows.length ? null : (
              <tr>
                <td colSpan={5} className="empty">
                  No vulnerability in this image has a fix.
                </td>
              </tr>
            )}
            {rows.map((m) => (
              // A CVE can be matched in two packages of one image, so the package and version tell its rows apart.
              <tr key={`${m.id} ${m.package} ${m.version}`}>
                <td>{m.id}</td>
                <td className={standsOut(m.severity) ? 'severity open-text' : 'severity'}>{capitalised(m.severity)}</td>
                <td>{m.package}</td>
                <td>{m.version}</td>
                <td>{fixText(m)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** What the page shows of an image's list, by what reading it gave. */
function Details({ details, fixedOnly, base }: { details: ManifestDetails; fixedOnly: boolean; base: string }) {
  switch (details.kind) {
    case 'read':
      return details.matches.length ? <MatchTable matches={details.matches} fixedOnly={fixedOnly} base={base} /> : <p className="detail-empty">No vulnerabilities found in this image.</p>;
    case 'too-large':
      return <DetailNote>Kubescape&apos;s list for this image is larger than 8 MiB, so netatlas shows only its counts.</DetailNote>;
    case 'forbidden':
      return (
        <div className="detail-note">
          <p>netatlas may not read the details of Kubescape&apos;s results here.</p>
          <DocLink href={GRANT_THE_ACCESS_AGAIN}>How to grant the access again</DocLink>
        </div>
      );
    case 'gone':
      return <DetailNote title="Details not available">Kubescape&apos;s full list for this image is no longer in the cluster. The counts above come from its summary.</DetailNote>;
    case 'unavailable':
      // The reason may be an answer, such as a 500, so the words do not say that Kubescape did not answer.
      return <DetailNote>netatlas could not get Kubescape&apos;s list for this image: {details.reason}.</DetailNote>;
    case 'unreadable':
      return <DetailNote>netatlas could not read Kubescape&apos;s list for this image: {details.reason}.</DetailNote>;
  }
}

export interface ContainerFindingsProps {
  readonly container: Container;
  /** What reading the image's list gave; null for a container with no result netatlas could read. */
  readonly details: ManifestDetails | null;
  /** Whether the lists show only the matches with a fix (`?fixed=1`). */
  readonly fixedOnly: boolean;
  /** The workload's findings page, which the Has a fix and Show all links lead back to. */
  readonly base: string;
}

/** One container: its image, its counts and scan time or why it has none, then its image's list or why it is not shown. */
export function ContainerFindings({ container: c, details, fixedOnly, base }: ContainerFindingsProps) {
  return (
    <div className="container-card">
      <div className="container-head">
        <div className="container-id">
          <h3 className="container-name">{c.container}</h3>
          {c.image ? <div className="container-image">{c.image}</div> : null}
        </div>
        {c.state.kind === 'counts' ? <CountsLine counts={c.state.counts} /> : null}
        <div className="muted">
          {c.state.kind === 'counts' ? (
            <>
              Scanned <LocalTime iso={c.state.scannedAt} />
            </>
          ) : (
            NO_COUNTS_TEXT[c.state.kind]
          )}
        </div>
      </div>
      {details ? <Details details={details} fixedOnly={fixedOnly} base={base} /> : null}
    </div>
  );
}
