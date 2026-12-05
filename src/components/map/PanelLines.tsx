import type { DetailLine } from '@/model/graph';

/** What draws each kind of line, as its short line in the panel is named: the picture carries no text of its own. */
const KIND_NAME: Readonly<Record<DetailLine['kind'], string>> = {
  networkpolicy: 'NetworkPolicy',
  cilium: 'Cilium policy',
  istio: 'Istio AuthorizationPolicy',
  observed: 'Kubescape saw it',
};

/**
 * The short line drawn beside a row of the panel, in the look the map gives that kind of line. It is a picture with a
 * name of its own, since its look alone tells a screen reader nothing.
 */
export function ShortLine({ name, className }: { name: string; className: string }) {
  return (
    <svg role="img" aria-label={name} width="24" height="8" viewBox="0 0 24 8" className={className}>
      <path d="M1 4 L23 4" />
    </svg>
  );
}

/**
 * A panel's lines, one row each: the peer, with what it says about the call under it, then a short line drawn as the
 * map draws its kind and the ports or the request in its kind's colour. A row's text stays the peer, the note and the
 * rule, since the drawn line is a picture named by its kind. A line netatlas cannot tell is drawn and named as the map
 * draws it, its kind's pattern thin and muted, and its note says why.
 */
export function LineList({ lines }: { lines: readonly DetailLine[] }) {
  return (
    <ul className="panel-lines">
      {lines.map((l, i) => {
        const unsure = !!l.cannotTell;
        return (
          <li key={`${l.peer}-${l.kind}-${l.label}-${i}`}>
            <span className="line-peer">
              {l.peer}
              {l.note ? <span className="panel-note"> ({l.note})</span> : null}
            </span>
            <span className="line-rule">
              <ShortLine name={unsure ? `${KIND_NAME[l.kind]}, cannot tell` : KIND_NAME[l.kind]} className={unsure ? `line-${l.kind} line-cannot-tell` : `line-${l.kind}`} />
              <span className={`mono ${unsure ? 'line-text-cannot-tell' : `line-text-${l.kind}`}`}>{l.label}</span>
            </span>
          </li>
        );
      })}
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
