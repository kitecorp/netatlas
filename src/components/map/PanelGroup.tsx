'use client';

import { createContext, type ReactNode, use, useId, useMemo, useState } from 'react';
import { useLayoutChoices } from '@/components/frame/choices-cookie';
import type { LayoutChoices, PanelGroupId } from '@/model/layout-choices';
import { groupStartsOpen } from '@/model/panel-groups';

export interface PanelGroupProps {
  readonly id: PanelGroupId;
  readonly title: string;
  /**
   * How many lines the group holds, beside its title and in its button's name, never in its region's name. Ways in
   * gives it in words (`2 or more`, `cannot tell`), as the Workloads list does, and the heading shows them as given.
   */
  readonly count?: number | string;
  readonly choices: LayoutChoices;
  /** Whether the map draws the lines Kubescape saw, which opens `Kubescape saw` until the person folds it. */
  readonly observedShown: boolean;
  /** What the group holds; a group with nothing in it is its heading alone, with nothing to fold. */
  readonly children?: ReactNode;
}

type Folded = Readonly<Partial<Record<PanelGroupId, boolean>>>;

interface Folds {
  readonly chosen: Folded;
  readonly choose: (id: PanelGroupId, open: boolean) => void;
}

const FoldsContext = createContext<Folds | null>(null);

/**
 * Holds what the person chose for each group above the panel, which is a new one for each workload, so a fold holds
 * until the page is left: with the cookie refused there is nothing else to remember it by.
 */
export function PanelFolds({ children }: { readonly children: ReactNode }) {
  const [chosen, setChosen] = useState<Folded>({});
  const folds = useMemo<Folds>(() => ({ chosen, choose: (id, open) => setChosen((c) => ({ ...c, [id]: open })) }), [chosen]);
  return <FoldsContext value={folds}>{children}</FoldsContext>;
}

/**
 * A group of a workload's panel under a heading that folds it. The heading is a button that says whether the group is
 * open, and the group is a region named by its title alone, so its count never changes what a screen reader calls it.
 * The person's choice is remembered for the group, not for one workload, in the layout cookie, and held by the
 * drawer's `PanelFolds` too, so neither the live refresh nor choosing another workload undoes it; until the person
 * chooses, the group starts as `groupStartsOpen` says, which follows the lines the map draws.
 */
export function PanelGroup({ id, title, count, choices, observedShown, children }: PanelGroupProps) {
  const titleId = useId();
  const bodyId = useId();
  const { update } = useLayoutChoices(choices);
  const folds = use(FoldsContext);
  if (!folds) throw new Error('A panel group is drawn inside a drawer, whose PanelFolds holds its fold.');
  const open = folds.chosen[id] ?? groupStartsOpen(id, choices.groups[id], observedShown);
  if (children === undefined || children === null) {
    return (
      <section className="panel-section fold" aria-labelledby={titleId}>
        <h3 className="section-title" id={titleId}>
          {title}
        </h3>
      </section>
    );
  }
  const toggle = () => {
    folds.choose(id, !open);
    update((c) => ({ ...c, groups: { ...c.groups, [id]: open ? 'folded' : 'open' } }));
  };
  return (
    <section className="panel-section fold" aria-labelledby={titleId}>
      <h3 className="fold-head">
        <button type="button" className="fold-button" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <span id={titleId}>{title}</span>
          {/* The space parts the title and the count in the button's name; the button's layout leaves it out. */}
          {count === undefined ? null : (
            <>
              {' '}
              <span className="fold-count">{count}</span>
            </>
          )}
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
            <path d="M2.5 4.5 L6 8 L9.5 4.5" />
          </svg>
        </button>
      </h3>
      <div id={bodyId} className="fold-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
