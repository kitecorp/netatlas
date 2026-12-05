import type { TreeLeaf, TreeView } from '@/model/access-tree';
import { AccessFilters } from './AccessFilters';
import { InPlaceForm } from './InPlaceForm';

export interface AccessTreeProps {
  /** The Tree's own address, which both forms are sent to. */
  readonly action: string;
  readonly view: TreeView;
  /** The namespaces the filter keeps (the `ns` parameters); null keeps every one. */
  readonly chosen: readonly string[] | null;
}

/** Where the line chosen is read back: a page loaded without scripts opens there. */
const READ_BACK = 'read-back';

/**
 * A line a role grants, as a button of the Tree's form: a press sends its key as `line`, so the page chosen is an
 * address of its own and works without scripts. The button's own value is the whole of what a press says.
 */
function Leaf({ leaf, chosen }: { leaf: TreeLeaf; chosen: TreeLeaf | null }) {
  return (
    <li>
      <button type="submit" name="line" value={leaf.key} className="tree-leaf" aria-pressed={leaf.key === chosen?.key}>
        {leaf.text}
      </button>
    </li>
  );
}

/**
 * The Tree: the Namespaces filter, the line chosen read back as a sentence, then each namespace, each subject granted
 * something there, each role that grants it and the lines the role grants. Names are written by whoever made the
 * objects, so each is a text child. Long lines wrap, so the page never scrolls sideways.
 *
 * The read-back is a status region that is on the page whatever is chosen, so a screen reader announces each new line
 * read back; a region made by the press would announce nothing. It takes the focus by script alone, for the jump to it.
 */
export function AccessTree({ action, view, chosen }: AccessTreeProps) {
  return (
    <>
      <AccessFilters action={action} namespaces={view.choices} chosen={chosen} />
      <p role="status" id={READ_BACK} tabIndex={-1} className="readback access-status">
        {view.chosen?.readback}
      </p>
      {view.empty === null ? null : <p className="empty">{view.empty}</p>}
      {view.namespaces.length > 0 ? (
        <InPlaceForm action={action} answer={READ_BACK}>
          {/* A press keeps the namespaces chosen. */}
          {(chosen ?? []).map((ns) => (
            <input key={ns} type="hidden" name="ns" value={ns} />
          ))}
          <ul className="tree">
            {view.namespaces.map((n) => (
              <li key={n.namespace}>
                {n.namespace}
                <ul>
                  {n.subjects.map((s) => (
                    <li key={`${s.kind} ${s.name}`}>
                      <span className="tree-kind">{s.kind}</span> {s.name}
                      <ul>
                        {s.roles.map((r) => (
                          <li key={r.role}>
                            {r.role}
                            <ul>
                              {r.leaves.map((leaf) => (
                                <Leaf key={leaf.key} leaf={leaf} chosen={view.chosen} />
                              ))}
                            </ul>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {n.cut === null ? null : <p className="muted">{n.cut}</p>}
              </li>
            ))}
          </ul>
        </InPlaceForm>
      ) : null}
      {view.cut === null ? null : <p className="muted">{view.cut}</p>}
    </>
  );
}
