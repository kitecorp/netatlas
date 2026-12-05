export interface Figure {
  readonly label: string;
  /** A look of its own for the label, such as a grade's pill; the label's words stay the same. */
  readonly labelClass?: string;
  readonly value: string;
  /** The lines under the value, each said after it; a line marked `severe` reads in the open colour. */
  readonly notes: readonly { readonly text: string; readonly severe?: boolean }[];
}

/**
 * A row of figures, each a card: its label, its value, then its notes. A description list, so a screen reader says each
 * value and note with the label they belong to, where a heading per figure would crowd the page's outline.
 */
export function Figures({ figures }: { figures: readonly Figure[] }) {
  return (
    <dl className="cards">
      {figures.map((f) => (
        <div key={f.label} className="card">
          <dt className="card-label">{f.labelClass ? <span className={f.labelClass}>{f.label}</span> : f.label}</dt>
          <dd className="card-value">{f.value}</dd>
          {f.notes.map((n) => (
            <dd key={n.text} className={n.severe ? 'card-note open-text' : 'card-note'}>
              {n.text}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}
