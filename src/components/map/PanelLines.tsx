import type { DetailLine } from '@/model/graph';

/** A panel's lines: each one's peer, what it says about the call, then the ports or the request, in its kind's colour. */
export function LineList({ lines }: { lines: readonly DetailLine[] }) {
  return (
    <ul className="panel-lines">
      {lines.map((l, i) => (
        <li key={`${l.peer}-${l.kind}-${l.label}-${i}`}>
          <span>
            {l.peer}
            {l.note ? <span className="panel-note"> ({l.note})</span> : null}
          </span>
          <span className={`mono line-text-${l.kind}`}>{l.label}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A panel's lines under their title, or `empty` when there are none. A list inside another section of the panel takes
 * the next heading level, so a screen reader's list of headings keeps it under that section.
 */
export function Lines({ id, title, lines, empty = 'None.', level = 3 }: { id: string; title: string; lines: readonly DetailLine[]; empty?: string; level?: 3 | 4 }) {
  const Heading = level === 3 ? 'h3' : 'h4';
  return (
    <section className="panel-section" aria-labelledby={id}>
      <Heading className={level === 3 ? 'section-title' : 'panel-subtitle'} id={id}>
        {title}
      </Heading>
      {lines.length ? <LineList lines={lines} /> : <p className="empty">{empty}</p>}
    </section>
  );
}
