import { LocalTime } from '@/components/frame/LocalTime';
import type { UnreadBanner, WithoutResultsNote } from '@/model/findings';
import { lastData, type FindingsSnapshot } from '@/model/findings-status';
import type { GrantHint } from '@/server/views';

/** The findings page of netatlas's docs, which each state links to its part of. */
const DOCS = 'https://kitecorp.github.io/netatlas/docs/findings.html';

/** The docs section on results netatlas cannot read. */
const CANNOT_READ_ANCHOR = 'when-kubescape-cannot-be-read';

/** A link out to the docs, marked as leaving netatlas. */
export function DocLink({ anchor, children }: { anchor: string; children: string }) {
  return (
    <a className="doc-link" href={`${DOCS}#${anchor}`}>
      {children}
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="icon-stroke">
        <path d="M5 2.5 H9.5 V7" />
        <path d="M9.5 2.5 L4 8" />
      </svg>
    </a>
  );
}

export interface FindingsStateProps {
  readonly findings: FindingsSnapshot;
  /** How to grant the read rule again, this cluster's way first. */
  readonly hints: readonly GrantHint[];
}

/**
 * What a findings page says about Kubescape before its findings: that it is being read, is not installed,
 * may not be read, or has stopped answering. Nothing once it is read; the findings themselves follow.
 */
export function FindingsState({ findings, hints }: FindingsStateProps) {
  switch (findings.state) {
    case 'read':
      return null;
    case 'connecting':
      return <p className="empty">Reading Kubescape&apos;s results.</p>;
    case 'not-installed':
      return (
        <section className="findings-state" aria-labelledby="findings-state-title">
          <h2 id="findings-state-title" className="findings-state-title">
            Kubescape is not installed in this cluster
          </h2>
          <DocLink anchor="install-kubescape">How to install Kubescape for netatlas</DocLink>
        </section>
      );
    case 'forbidden':
      return (
        <section className="findings-state findings-state-warn" aria-labelledby="findings-state-title">
          <h2 id="findings-state-title" className="findings-state-title">
            netatlas may not read Kubescape&apos;s results here
          </h2>
          {hints.map((h) => (
            <div key={h.login} className="grant-hint">
              <p>{h.text}</p>
              <pre className="command">
                <code>{h.command}</code>
              </pre>
            </div>
          ))}
          <DocLink anchor="grant-the-access-again">How to grant the access again</DocLink>
        </section>
      );
    case 'unavailable': {
      const last = lastData(findings);
      return (
        <>
          <p className="banner banner-warn">
            Kubescape has not answered since <LocalTime iso={findings.since.toISOString()} />: {findings.reason}.
          </p>
          {last ? (
            <p className="muted findings-lead">
              These are the findings read at <LocalTime iso={last.at.toISOString()} />.
            </p>
          ) : null}
        </>
      );
    }
  }
}

/** The docs section that says why a side has no counts, by why it has none. */
const WITHOUT_RESULTS_LINKS: Readonly<Record<WithoutResultsNote['state'], { readonly anchor: string; readonly text: string }>> = {
  none: { anchor: 'why-a-side-has-no-results', text: 'Why a side has no results' },
  'cannot-read': { anchor: CANNOT_READ_ANCHOR, text: 'When Kubescape cannot be read' },
};

/** Said for a side no workload has a counted result on, where empty cells would read as nothing found. */
export function WithoutResults({ note }: { note: WithoutResultsNote }) {
  const link = WITHOUT_RESULTS_LINKS[note.state];
  return (
    <p className="banner no-results">
      {note.text} <DocLink anchor={link.anchor}>{link.text}</DocLink>
    </p>
  );
}

/** The records netatlas could not read: the banner's sentence, then each record and why, behind a disclosure that works without scripts. */
export function Unread({ banner }: { banner: UnreadBanner }) {
  return (
    <div className="banner unread">
      <p>{banner.text}</p>
      <details>
        <summary>Which results, and why</summary>
        <ul>
          {banner.lines.map((line, i) => (
            // Two records with no name can give the same line.
            <li key={`${i} ${line}`}>{line}</li>
          ))}
        </ul>
      </details>
      <DocLink anchor={CANNOT_READ_ANCHOR}>When Kubescape cannot be read</DocLink>
    </div>
  );
}
