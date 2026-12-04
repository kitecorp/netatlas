import { Fragment, type ReactNode } from 'react';
import { LocalTime } from '@/components/frame/LocalTime';
import { NO_COUNTS_TEXT, type ContainerFindings as Container } from '@/model/findings';
import { emptyListText, fixText, goneListText, GRADES, imageListHref, matchRows, standsOut, type Match } from '@/model/findings-details';
import { capitalised } from '@/model/format';
import type { Counts } from '@/model/kubescape';
import { containerLoadedText, NO_LOADED_LIST, type LoadedSide } from '@/model/loaded';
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

/** The switches of an image's list, as links that keep each other: with a fix only or all, loaded packages only or all. */
export interface ListSwitches {
  readonly fixedOnly: boolean;
  readonly loadedOnly: boolean;
  /** The workload's Findings tab, which the links lead back to. */
  readonly base: string;
}

/** The link that turns Has a fix on or off, keeping the other switch. */
function FixedSwitch({ show: { fixedOnly, loadedOnly, base } }: { show: ListSwitches }) {
  return fixedOnly ? (
    <a className="toggle toggle-on" href={imageListHref(base, { fixed: false, loaded: loadedOnly })}>
      Show all
    </a>
  ) : (
    <a className="toggle" href={imageListHref(base, { fixed: true, loaded: loadedOnly })}>
      Has a fix
    </a>
  );
}

/** The link that turns Only loaded on or off, keeping the other switch. */
function LoadedSwitch({ show: { fixedOnly, loadedOnly, base } }: { show: ListSwitches }) {
  return loadedOnly ? (
    <a className="toggle toggle-on" href={imageListHref(base, { fixed: fixedOnly, loaded: false })}>
      All packages
    </a>
  ) : (
    <a className="toggle" href={imageListHref(base, { fixed: fixedOnly, loaded: true })}>
      Only loaded
    </a>
  );
}

/**
 * The way back to all packages, with what the card shows in place of a list of loaded packages: a sentence beside it, or
 * a note under it. The image may hold vulnerabilities in packages the container did not load, and on a workload of one
 * container this is the only switch on the page that leads to them.
 */
function LoadedBar({ show, text = null, children = null }: { show: ListSwitches; text?: string | null; children?: ReactNode }) {
  return (
    <div className="detail-list">
      <div className="detail-bar">
        <div className="detail-switches">
          <LoadedSwitch show={show} />
        </div>
        {text ? <span className="muted">{text}</span> : null}
      </div>
      {children}
    </div>
  );
}

/**
 * An image's matches, all or only those with a fix, of every package or of the loaded ones, with the links that switch
 * them. A list with no match at all says why in place of the table; one of loaded packages keeps the way back to all of
 * them beside it, since the image may hold vulnerabilities in packages the container did not load. A list that Has a fix
 * empties says why in its empty row. Every such sentence is the model's (`emptyListText`).
 */
function MatchTable({ matches, show }: { matches: readonly Match[]; show: ListSwitches }) {
  const { fixedOnly, loadedOnly } = show;
  const { rows, line } = matchRows(matches, fixedOnly, loadedOnly);
  const empty = emptyListText(matches, fixedOnly, loadedOnly);
  if (!matches.length) return loadedOnly ? <LoadedBar show={show} text={empty} /> : <p className="detail-empty">{empty}</p>;
  return (
    <div className="detail-list">
      <div className="detail-bar">
        <div className="detail-switches">
          <FixedSwitch show={show} />
          <LoadedSwitch show={show} />
        </div>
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
            {empty === null ? null : (
              <tr>
                <td colSpan={5} className="empty">
                  {empty}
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

/** What the page shows of an image's list, by what reading it gave; a note in place of a loaded list keeps the way back. */
function Details({ details, show }: { details: ManifestDetails; show: ListSwitches }) {
  if (details.kind === 'read') return <MatchTable matches={details.matches} show={show} />;
  const note = <DetailsNote details={details} loadedOnly={show.loadedOnly} />;
  return show.loadedOnly ? <LoadedBar show={show}>{note}</LoadedBar> : note;
}

/** Why an image's list is not shown, by what reading it gave. */
function DetailsNote({ details, loadedOnly }: { details: Exclude<ManifestDetails, { kind: 'read' }>; loadedOnly: boolean }) {
  switch (details.kind) {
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
      return <DetailNote title="Details not available">{goneListText(loadedOnly)}</DetailNote>;
    case 'unavailable':
      // The reason may be an answer, such as a 500, so the words do not say that Kubescape did not answer.
      return <DetailNote>netatlas could not get Kubescape&apos;s list for this image: {details.reason}.</DetailNote>;
    case 'unreadable':
      return <DetailNote>netatlas could not read Kubescape&apos;s list for this image: {details.reason}.</DetailNote>;
  }
}

export interface ContainerFindingsProps {
  readonly container: Container;
  /** The container's Loaded side (`containerLoaded`). */
  readonly loaded: LoadedSide;
  /** What reading the image's list gave; null for a container with no result netatlas could read, or no list asked for. */
  readonly details: ManifestDetails | null;
  readonly show: ListSwitches;
}

/**
 * The container's Loaded line, beside the counts of all its vulnerabilities: every grade named, or the words and why.
 * Counts of a container still learning can still grow, so their words say so far, and why, in place of the grades.
 * A container without counts of its own says so once, under its name, and Loaded would only say it again.
 */
function LoadedLine({ side }: { side: LoadedSide }) {
  return (
    <div className="loaded-line">
      <span className="muted">Loaded</span>
      {side.kind === 'counts' && !side.soFar ? <CountsLine counts={side.counts} /> : <span>{containerLoadedText(side)}</span>}
    </div>
  );
}

/**
 * One container: its image, its counts and scan time or why it has none, its Loaded line, then its image's list or why
 * it is not shown. With only the loaded packages asked for, a counted container without loaded counts has no such list:
 * its Loaded line already says why, so in its place the card says only that there is none, beside the way back.
 */
export function ContainerFindings({ container: c, loaded, details, show }: ContainerFindingsProps) {
  const counted = c.state.kind === 'counts';
  return (
    <div className="container-card">
      <div className="container-head">
        <div className="container-id">
          <h3 className="container-name">{c.container}</h3>
          {c.image ? <div className="container-image">{c.image}</div> : null}
        </div>
        {c.state.kind === 'counts' ? <CountsLine counts={c.state.counts} /> : null}
        {counted ? <LoadedLine side={loaded} /> : null}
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
      {details ? <Details details={details} show={show} /> : null}
      {!details && counted && show.loadedOnly && loaded.kind !== 'counts' ? <LoadedBar show={show} text={NO_LOADED_LIST} /> : null}
    </div>
  );
}
