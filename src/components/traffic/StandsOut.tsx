import type { StandsOutGroup, StandsOutTone } from '@/model/traffic';

/** The prototype's look of each tone: the open colour, the warning one, or the plain card. */
const TONE_CLASS: Readonly<Record<StandsOutTone, string>> = { normal: 'notice', open: 'notice notice-open', warn: 'notice notice-warn' };

/**
 * What stands out, in the Traffic map's drawer: the model's groups, each item with its reason, then its notes. The map
 * is a part of the Traffic page under a heading of level 2, so this panel's heading is of level 3 and its groups' of
 * level 4. The heading takes the focus when the drawer opens.
 */
export function StandsOut({ groups, notes }: { groups: readonly StandsOutGroup[]; notes: readonly string[] }) {
  return (
    <>
      <div className="drawer-head">
        <h3 className="side-title" id="stands-out-title" tabIndex={-1}>
          What stands out
        </h3>
      </div>
      <div className="drawer-body">
        {groups.length === 0 ? <p className="empty">Nothing stands out.</p> : null}
        {groups.map((group, i) => (
          <section key={group.title} className={TONE_CLASS[group.tone]} aria-labelledby={`stands-out-${i}`}>
            <h4 id={`stands-out-${i}`}>{group.title}</h4>
            <ul>
              {group.items.map((item) => (
                <li key={item.id} className="stands-out-item">
                  <span>{item.text}</span>
                  <span className="stands-out-reason">{item.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {/* The model names each workload so no two can be mistaken, so no two notes are the same. */}
        {notes.map((note) => (
          <p key={note} className="stands-out-note">
            {note}
          </p>
        ))}
      </div>
    </>
  );
}
