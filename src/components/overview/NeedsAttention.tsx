import { LocalTime } from '@/components/frame/LocalTime';
import type { Attention } from '@/model/overview';

const TONES: Readonly<Record<string, string>> = {
  'Policies not enforced': 'notice notice-warn',
  'Open and vulnerable': 'notice notice-open',
  'Open workloads': 'notice notice-open',
  'Egress the mesh needs': 'notice notice-warn',
};

/** needsAttention's items under their titles, one line each; an item that names its page links to it. */
export function NeedsAttention({ items }: { items: readonly Attention[] }) {
  const groups = new Map<string, Attention[]>();
  for (const item of items) groups.set(item.title, [...(groups.get(item.title) ?? []), item]);
  return (
    <aside className="side" aria-labelledby="attention-title">
      <h2 className="side-title" id="attention-title">
        Needs attention
      </h2>
      {[...groups].map(([title, lines], i) =>
        title ? (
          <section key={title} className={TONES[title] ?? 'notice'} aria-labelledby={`attention-${i}`}>
            <h3 id={`attention-${i}`}>{title}</h3>
            <ul>
              {lines.map((line) => (
                <li key={line.text}>
                  {line.href ? <a href={line.href}>{line.text}</a> : line.text}
                  {/* While Kubescape does not answer, the count is from an earlier read, which the item dates. */}
                  {line.readAt ? (
                    <span className="muted">
                      {' '}
                      Findings read at <LocalTime iso={line.readAt} />.
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          lines.map((line) => (
            <p key={line.text} className="empty">
              {line.text}
            </p>
          ))
        ),
      )}
    </aside>
  );
}
