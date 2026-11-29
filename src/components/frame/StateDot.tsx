/**
 * The dot beside a source's line: filled while the source answers, an empty ring while it does not. It is drawn
 * only; the line beside it says the state in words.
 */
export function StateDot({ live, size }: { live: boolean; size: 8 | 10 }) {
  const r = size / 2;
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {live ? <circle cx={r} cy={r} r={r} fill="var(--ok)" /> : <circle cx={r} cy={r} r={r - 0.75} fill="none" stroke="var(--muted)" strokeWidth="1.5" />}
    </svg>
  );
}
