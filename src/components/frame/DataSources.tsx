import type { SourceLine } from '@/model/data-sources';
import { StateDot } from './StateDot';

/**
 * Where the data comes from, a disclosure at the header's end. It is a picker, so the frame's OutsidePress closes it on
 * a press outside and on Escape, giving the focus back to its summary, and it works with no script. While a source
 * answers for no cluster, the summary carries that source's ring, so it is seen on every page before the list is
 * opened, and named for a screen reader; the summary's words stay the same, so it is always found by them.
 */
export function DataSources({ lines }: { readonly lines: readonly SourceLine[] }) {
  const down = lines.some((line) => !line.live);
  return (
    <details className="picker picker-plain sources">
      <summary>
        Data sources
        {down ? (
          <span role="img" aria-label="A source does not answer" className="sources-down">
            <StateDot live={false} size={8} />
          </span>
        ) : null}
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
      </summary>
      <ul className="picker-menu sources-list" aria-label="Data sources">
        {lines.map((line) => (
          <li key={line.label} className="dot-line">
            <StateDot live={line.live} size={8} />
            {line.label}
          </li>
        ))}
      </ul>
    </details>
  );
}
