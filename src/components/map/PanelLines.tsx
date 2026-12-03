import type { DetailLine } from '@/model/graph';

/** What draws each kind of line, as its short line in the panel is named: the picture carries no text of its own. */
const KIND_NAME: Readonly<Record<DetailLine['kind'], string>> = { networkpolicy: 'NetworkPolicy', istio: 'Istio AuthorizationPolicy', observed: 'Kubescape saw it' };

/**
 * A panel's lines, one row each: the peer, with what it says about the call under it, then a short line drawn as the
 * map draws its kind and the ports or the request in its kind's colour. A row's text stays the peer, the note and the
 * rule, since the drawn line is a picture named by its kind.
 */
export function LineList({ lines }: { lines: readonly DetailLine[] }) {
  return (
    <ul className="panel-lines">
      {lines.map((l, i) => (
        <li key={`${l.peer}-${l.kind}-${l.label}-${i}`}>
          <span className="line-peer">
            {l.peer}
            {l.note ? <span className="panel-note"> ({l.note})</span> : null}
          </span>
          <span className="line-rule">
            <svg role="img" aria-label={KIND_NAME[l.kind]} width="24" height="8" viewBox="0 0 24 8" className={`line-${l.kind}`}>
              <path d="M1 4 L23 4" />
            </svg>
            <span className={`mono line-text-${l.kind}`}>{l.label}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A panel's lines, or `empty` when there are none. */
export function LinesOrEmpty({ lines, empty = 'None.' }: { lines: readonly DetailLine[]; empty?: string }) {
  return lines.length ? <LineList lines={lines} /> : <p className="empty">{empty}</p>;
}

/** A list of lines under its own title, inside a group of the panel, so its heading takes the level under the group's. */
export function Lines({ id, title, lines, empty }: { id: string; title: string; lines: readonly DetailLine[]; empty?: string }) {
  return (
    <section className="panel-section" aria-labelledby={id}>
      <h4 className="panel-subtitle" id={id}>
        {title}
      </h4>
      <LinesOrEmpty lines={lines} {...(empty === undefined ? {} : { empty })} />
    </section>
  );
}
