'use client';

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { moveIntoSight } from '@/model/keep-in-sight';
import { PanelFolds } from './PanelGroup';
import { type DrawerApi, useDrawerSlot } from './room';

export interface DrawerProps {
  readonly control: 'Workload panel' | 'What stands out';
  /** The workload the panel shows, given only when the map draws it. */
  readonly chosen?: { readonly id: string; readonly name: string };
  readonly openAtStart: boolean;
  readonly children: ReactNode;
}

/** The heading each drawer is named by, which takes the focus when it opens. */
const HEADING: Readonly<Record<DrawerProps['control'], string>> = { 'Workload panel': 'panel-title', 'What stands out': 'stands-out-title' };

/** The page's drawer, for the parts that open it; null on a page without one. */
export function useDrawer(): DrawerApi | null {
  return useDrawerSlot().drawer;
}

/**
 * Where the open drawer starts across the window, as it stands once it has slid in; undefined while it is closed. The
 * map moves a box it covers to the left of this.
 */
export function coveredFrom(): number | undefined {
  const open = document.querySelector<HTMLElement>('[data-drawer="open"]');
  return open ? document.documentElement.clientWidth - open.offsetWidth : undefined;
}

/** The link of a workload's box as it is drawn now: the one a person can reach, not hidden and not under an inert part. */
function shownLink(id: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('a[data-workload]')].find((a) => a.dataset['workload'] === id && !a.closest('[inert]') && a.getClientRects().length > 0);
}

/**
 * A panel over the right of the page, with its control at the toolbar's end. It is not a dialog: nothing is inert,
 * the focus is not held in it, and the map stays usable beside it. Opening it puts the focus on the panel's heading.
 * Closing it, by `Close panel`, Escape or the control, gives the focus back to the chosen box, or to the control when
 * that box is gone, when the focus was in the drawer. The focus never stays under it: a box it covers moves out from
 * under it (the map does that), and anything else it covers that takes the focus closes it. Whether it is open is the
 * page's own state, above the parts the live refresh renders again, so a refresh neither opens nor closes it.
 */
export function Drawer({ control, chosen, openAtStart, children }: DrawerProps) {
  const { place } = useDrawerSlot();
  const [isOpen, setOpen] = useState(openAtStart);
  // Counts the presses that opened it, so each one gives the focus to the heading, even with the drawer already open.
  const [opened, setOpened] = useState(0);
  // The box pressed while no workload was chosen: its panel comes with the page, so until a chosen workload comes the
  // drawer shows nothing rather than the sentence that asks to choose one. The box says which it is, as the focus
  // cannot: some browsers do not focus a link the pointer presses.
  const [awaiting, setAwaiting] = useState<string | undefined>(undefined);
  // The box whose press opened the drawer last, if a box did.
  const pressed = useRef<string | undefined>(undefined);
  const aside = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const giveBack = useRef(false);
  const chosenId = chosen?.id;
  const chosenNow = useRef(chosenId);
  useEffect(() => {
    chosenNow.current = chosenId;
  }, [chosenId]);
  // Once a chosen workload has come the drawer waits no more, so when none is chosen again (Back, or the workload left
  // the map) it shows the sentence that asks to choose one. Set while rendering, so no frame shows the wait after it.
  if (chosenId !== undefined && awaiting !== undefined) setAwaiting(undefined);
  const heading = HEADING[control];

  const open = useCallback((box?: string) => {
    pressed.current = box;
    setAwaiting(chosenNow.current === undefined ? box : undefined);
    setOpen(true);
    setOpened((n) => n + 1);
  }, []);
  const close = useCallback(() => {
    const active = document.activeElement;
    giveBack.current = active === null || active === document.body || (aside.current?.contains(active) ?? false);
    setOpen(false);
    setAwaiting(undefined);
  }, []);
  const api = useMemo(() => ({ open, close, isOpen }), [open, close, isOpen]);
  useEffect(() => {
    place(api);
    return () => place(null);
  }, [api, place]);

  useEffect(() => {
    // It runs only in the render that opens the drawer, as `heading` follows the page's one control, so it never gives
    // the focus to a closed drawer; a panel that comes later takes it on its own, unless the drawer was closed by then.
    if (opened === 0) return;
    // A box of another workload: its panel comes with the page, and its heading takes the focus as it appears.
    const going = pressed.current;
    if (going !== undefined && going !== chosenNow.current) return;
    document.getElementById(heading)?.focus({ preventScroll: true });
  }, [opened, heading]);

  useEffect(() => {
    if (isOpen || !giveBack.current) return;
    giveBack.current = false;
    const link = chosenId === undefined ? undefined : shownLink(chosenId);
    (link ?? button.current)?.focus({ preventScroll: true });
  }, [isOpen, chosenId]);

  useEffect(() => {
    if (!isOpen) return;
    const onFocus = (event: FocusEvent) => {
      const panel = aside.current, target = event.target, left = coveredFrom();
      if (!panel || !(target instanceof HTMLElement) || panel.contains(target) || left === undefined) return;
      // The drawer runs the window's whole height, and the browser scrolls a focused element into the window.
      const at = target.getBoundingClientRect();
      if (at.right <= left || at.width === 0) return;
      // The map moves a box the keyboard reaches out from under the drawer, where there is room beside it.
      const canvas = target.closest('.react-flow__node') ? target.closest('.react-flow') : null;
      if (canvas && (!target.matches(':focus-visible') || moveIntoSight(at, canvas.getBoundingClientRect(), left) !== null)) return;
      close();
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [isOpen, close]);

  const name = chosen ? `${control}: ${chosen.name}` : control;
  // What the control shows beside its icon: the chosen workload, or, for What stands out, its own words.
  const words = control === 'What stands out' ? control : chosen?.name;
  const shown = isOpen ? !(awaiting !== undefined && chosen === undefined) : chosen !== undefined;
  return (
    <>
      <button ref={button} type="button" className="tool-button drawer-control" aria-label={name} title={name} aria-expanded={isOpen} aria-controls="page-drawer" onClick={() => (isOpen ? close() : open())}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2" />
          <path d="M9.75 2.25 V13.75" />
          <path d="M6.25 6 L4.5 8 L6.25 10" />
        </svg>
        {words ? <span className={chosen ? 'drawer-control-name mono' : 'drawer-control-name'}>{words}</span> : null}
      </button>
      <aside ref={aside} id="page-drawer" className="drawer" data-drawer={isOpen ? 'open' : 'closed'} aria-labelledby={heading}>
        <button type="button" className="drawer-close" aria-label="Close panel" title="Close panel" onClick={close}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" />
          </svg>
        </button>
        {/* Closed with no workload chosen, it holds nothing: the page's hint already asks for one. The folds of the
            panel's groups are held here, out of the panel, which is a new one for each workload. */}
        <PanelFolds>{shown ? children : null}</PanelFolds>
      </aside>
    </>
  );
}
