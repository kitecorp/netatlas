import { DocLink, GrantHints } from '@/components/findings/FindingsState';
import { LocalTime } from '@/components/frame/LocalTime';
import type { ConnectionsNote } from '@/model/connections-note';
import { STATE_TEXTS } from '@/model/findings';
import type { WorkloadDetail } from '@/model/graph';
import { KUBESCAPE_PAGE, NODE_AGENT_NEEDS } from '@/model/help-links';
import {
  ALLOWED_NOT_SEEN,
  ALLOWED_NOT_SEEN_ONLY_COMPLETE,
  earlierText,
  emptyCallsText,
  initWithoutRecordSentence,
  notRecordedSentence,
  SIDECAR_WITHOUT_RECORD,
  stateSentence,
  UNTIL,
  WINDOW_LINE,
  type ObservedWorkload,
} from '@/model/observed';
import type { GrantHint } from '@/server/views';
import { LineList, Lines } from './PanelLines';

/** What a cluster's connections say for the panel: the note (`connectionsNote`) and, for a note that asks for the grant, how to grant it. */
export interface KubescapeNote {
  readonly note: ConnectionsNote;
  readonly hints: readonly GrantHint[];
  /** The line for the records netatlas could not read that no workload's panel names (`observedModel`); null for none. */
  readonly unshown: string | null;
}

/** The words of each docs page a connections note links. */
const NOTE_LINKS: Readonly<Record<string, string>> = {
  [KUBESCAPE_PAGE]: 'How to install Kubescape for netatlas',
  [NODE_AGENT_NEEDS]: 'Why the node agent may not run',
};

/** A note in place of the records, its text in an element of its own, then its link. The panel, the legend and Outbound's state line say it. */
export function NoteText({ note }: { note: Extract<ConnectionsNote, { kind: 'none' }> }) {
  const words = note.link === null ? undefined : NOTE_LINKS[note.link];
  return (
    <>
      <span>{note.text}</span>
      {note.link !== null && words ? <DocLink href={note.link}>{words}</DocLink> : null}
    </>
  );
}

/** While Kubescape does not answer, when the records shown were read, in the reader's own zone. */
export function ReadAt({ iso }: { iso: string }) {
  return (
    <span>
      Kubescape is not answering; connections read at <LocalTime iso={iso} />.
    </span>
  );
}

/**
 * While Kubescape does not answer, when the findings shown were read (`findingsReadAt`), in the reader's own zone: the
 * map panel's state line, said as a sentence of its own as ReadAt says the connections'.
 */
export function FindingsReadAt({ iso }: { iso: string }) {
  return (
    <span>
      {STATE_TEXTS.unavailable}; findings read at <LocalTime iso={iso} />.
    </span>
  );
}

/** A sentence that may hold UNTIL, with the time a record still learning ends written there in the reader's own zone. */
export function Timed({ text, until }: { text: string; until: string | null }) {
  const [before, after] = text.split(UNTIL);
  if (until === null || after === undefined) return text;
  return (
    <>
      {before}
      <LocalTime iso={until} />
      {after}
    </>
  );
}

/** Istio's containers of the workload, each with its record's state and its own traffic, listed apart from the workload's calls. */
function IstioPart({ istio }: { istio: ObservedWorkload['istio'] }) {
  return (
    <section className="panel-section" aria-labelledby="panel-istio">
      <h4 className="panel-subtitle" id="panel-istio">
        Istio&apos;s containers
      </h4>
      {istio.map((c) => (
        <div key={c.container} className="panel-istio">
          <p className="panel-row">
            <span className="mono">{c.container}</span>
            <span className="muted">{c.state}</span>
          </p>
          {c.calls.length ? <LineList lines={c.calls} /> : null}
        </div>
      ))}
    </section>
  );
}

/**
 * What Kubescape saw the workload do: the state of its record and why calls may be missing, who
 * called it (the addresses outside after its workloads, which draw no line), what it called, what a policy allows that
 * it did not see, Istio's containers apart, the suggested NetworkPolicy, and the window Kubescape learns in.
 */
function Record({ w, suggestion }: { w: ObservedWorkload; suggestion: WorkloadDetail['suggestion'] }) {
  const until = w.state.kind === 'still-learning' ? w.state.until : null;
  const sentence = stateSentence(w);
  return (
    <>
      {sentence !== null ? (
        <p className="panel-state">
          <Timed text={sentence} until={until} />
        </p>
      ) : null}
      {w.state.kind === 'not-recorded'
        ? w.state.containers.map((n) => (
            <p key={n.container} className="panel-state">
              {notRecordedSentence(n)}
            </p>
          ))
        : null}
      {w.initWithoutRecord.map((name) => (
        <p key={name} className="panel-state">
          {initWithoutRecordSentence(name)}
        </p>
      ))}
      {w.sidecarWithoutRecord ? <p className="panel-state">{SIDECAR_WITHOUT_RECORD}</p> : null}
      <Lines id="panel-called-it" title="Called it" lines={[...w.calledIt, ...w.calledFromOutside]} empty={emptyCallsText(w.state)} />
      <Lines id="panel-it-called" title="It called" lines={w.itCalled} empty={emptyCallsText(w.state)} />
      {w.selectors.map((s) => (
        <p key={s} className="muted panel-state">
          {s}
        </p>
      ))}
      {w.allowedNotSeen === null ? (
        <p className="muted panel-state">{w.allowedNotSeenNote ?? ALLOWED_NOT_SEEN_ONLY_COMPLETE}</p>
      ) : (
        <Lines id="panel-allowed-not-seen" title={ALLOWED_NOT_SEEN} lines={w.allowedNotSeen} />
      )}
      {w.istio.length ? <IstioPart istio={w.istio} /> : null}
      {w.earlierRecords ? <p className="muted panel-state">{earlierText(w.earlierRecords)}</p> : null}
      {suggestion ? (
        <a className="panel-policy" href={suggestion.href}>
          <span>Suggested NetworkPolicy</span>
          <span className={w.offered ? 'ok-text' : 'muted'}>
            <Timed text={suggestion.state} until={until} />
          </span>
        </a>
      ) : null}
      {w.window ? <p className="muted panel-state">{WINDOW_LINE(w.window)}</p> : null}
    </>
  );
}

/**
 * What the panel's group `Kubescape saw` holds: the cluster's note in place of the records, with how to grant the read
 * rules where it asks for them; else the line above the records and the time they were read while Kubescape does not
 * answer, then the workload's record.
 */
export function KubescapeSection({ note, hints, unshown, observed, suggestion }: KubescapeNote & { observed: ObservedWorkload | null; suggestion: WorkloadDetail['suggestion'] }) {
  if (note.kind === 'none') {
    return (
      <>
        <p className="muted panel-state panel-note-line">
          <NoteText note={note} />
        </p>
        {note.grant ? <GrantHints hints={hints} /> : null}
      </>
    );
  }
  return (
    <>
      {note.above ? <p className="warn-text panel-state">{note.above}</p> : null}
      {unshown ? <p className="warn-text panel-state">{unshown}</p> : null}
      {note.readAt ? (
        <p className="muted panel-state">
          <ReadAt iso={note.readAt} />
        </p>
      ) : null}
      {observed ? <Record w={observed} suggestion={suggestion} /> : null}
    </>
  );
}
