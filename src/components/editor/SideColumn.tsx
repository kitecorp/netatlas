import { groupsOf, isOpen, type Draft, type RuleInput, type Side } from '@/editor/draft';
import { RuleGroup } from './RuleGroup';

const NOTE = {
  in: { open: 'Open: anything may call in. These rules apply once you restrict it.', restricted: 'Restricted: only these may call in.' },
  out: { open: 'Open: they may call anything. These rules apply once you restrict it.', restricted: 'Restricted: only these may be called.' },
} as const;

export interface SideColumnProps {
  readonly side: Side;
  /** The id of the side's title, which names the column for assistive technology. */
  readonly labelledBy: string;
  readonly draft: Draft;
  readonly ns: string;
  /** What the suggestion page writes beside the rows, by row id, and under the boxes, by `<side>:<group>`. */
  readonly notes: { readonly rows: ReadonlyMap<string, readonly string[]>; readonly groups: ReadonlyMap<string, string> };
  /** The open Add rule menu, as `<side>:<group>`. */
  readonly menu: string | null;
  readonly onMenu: (menu: string | null) => void;
  readonly onAdd: (input: RuleInput) => void;
  readonly onForm: (input: RuleInput) => void;
  readonly onRemove: (id: string) => void;
}

/** The heading of one side: who may call in, or what the pods may call, and whether the side is open. */
export function SideHead({ side, open, titleId }: { side: Side; open: boolean; titleId: string }) {
  return (
    <div className={`side-head side-head-${side}`}>
      <div className="side-head-title" id={titleId}>{side === 'in' ? 'Who may call in' : 'What they may call'}</div>
      <div className={open ? 'side-note warn-text' : 'side-note muted'}>{NOTE[side][open ? 'open' : 'restricted']}</div>
    </div>
  );
}

/** One side's three boxes, joined by a line to its lock. */
export function SideColumn({ side, labelledBy, draft, ns, notes, menu, onMenu, onAdd, onForm, onRemove }: SideColumnProps) {
  const open = isOpen(draft, side);
  return (
    <div role="group" aria-labelledby={labelledBy} className={`side-column side-column-${side} bus-${open ? 'open' : 'restricted'}`}>
      {groupsOf(draft, side).map((g) => {
        const key = `${side}:${g.group}`;
        return (
          <RuleGroup
            key={g.group}
            side={side}
            group={g.group}
            title={g.title}
            rows={g.rows}
            notes={notes.rows}
            note={notes.groups.get(key) ?? null}
            open={open}
            menuOpen={menu === key}
            ns={ns}
            onMenu={() => onMenu(menu === key ? null : key)}
            onAdd={onAdd}
            onForm={onForm}
            onRemove={onRemove}
          />
        );
      })}
    </div>
  );
}
