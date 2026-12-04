'use client';

import { createContext, type ReactNode, use, useEffect, useMemo, useRef, useState } from 'react';
import { readOpenParts } from '@/components/frame/open-parts';
import { escapeCloses } from '@/model/escape-order';

export interface Room {
  /** Whether the room fills the window over the rest of the page. */
  readonly full: boolean;
  setFull(on: boolean): void;
}

// Outside a room nothing is full screen, so a map drawn on its own reads `full` as false.
const RoomContext = createContext<Room>({ full: false, setFull: () => undefined });

/** The map's room: whether it fills the window now. */
export const useRoom = (): Room => use(RoomContext);

/** What the page's drawer offers the parts around it: a box of the map opens it, and Escape closes it. */
export interface DrawerApi {
  /** Opens it; a box that opens it names its workload, whose panel the drawer then waits for. */
  open(box?: string): void;
  close(): void;
  readonly isOpen: boolean;
}

interface DrawerSlot {
  readonly drawer: DrawerApi | null;
  place(drawer: DrawerApi | null): void;
}

// The drawer sits at the toolbar's end and the boxes in the map beside it, so the room holds it for both.
const DrawerSlotContext = createContext<DrawerSlot>({ drawer: null, place: () => undefined });

/** The room's drawer, for the drawer to place itself and for the parts that open it; null on a page without one. */
export const useDrawerSlot = (): DrawerSlot => use(DrawerSlotContext);

/**
 * Makes inert every element of the frame that is neither the room nor one of the room's ancestors, so the keyboard and
 * assistive technology reach only the room while it fills the window. Returns the elements it made inert, so leaving
 * gives back only those and leaves alone an element that was inert for its own reasons.
 */
function makeRestInert(room: HTMLElement, frame: Element): HTMLElement[] {
  const made: HTMLElement[] = [];
  for (let inside: HTMLElement = room; inside !== frame && inside.parentElement; inside = inside.parentElement) {
    for (const sibling of inside.parentElement.children) {
      if (sibling === inside || !(sibling instanceof HTMLElement) || sibling.inert) continue;
      sibling.inert = true;
      made.push(sibling);
    }
    if (inside.parentElement === frame) break;
  }
  return made;
}

/**
 * The toolbar, the map and the legend, which full screen takes together over the window. Full screen is the page's own
 * state, above the parts the live refresh renders again, so a refresh never leaves it; it is not remembered. While it is
 * on, `<html>` carries `data-full`, which the page's Escape order reads, and the rest of the frame is inert. The room
 * also holds the page's drawer, which Escape closes before it leaves full screen.
 */
export function MapRoom({ children }: { readonly children: ReactNode }) {
  const [full, setFull] = useState(false);
  const [drawer, place] = useState<DrawerApi | null>(null);
  // The drawer as it is now, for the Escape listener, which is added once.
  const drawerNow = useRef<DrawerApi | null>(null);
  useEffect(() => {
    drawerNow.current = drawer;
  }, [drawer]);
  const room = useRef<HTMLDivElement>(null);
  // Leaving full screen by Escape gives the focus to the button that entered it, once the room is back in the page.
  const focusButton = useRef(false);

  useEffect(() => {
    const el = room.current;
    const frame = el?.closest('.frame');
    if (!full || !el || !frame) return;
    const html = document.documentElement;
    html.setAttribute('data-full', '');
    let made = makeRestInert(el, frame);
    // The live refresh may add an element beside the room or one of its ancestors (a banner, a note); it is inert too.
    const watch = new MutationObserver(() => made.push(...makeRestInert(el, frame)));
    for (let e: Element | null = el.parentElement; e && e !== frame.parentElement; e = e.parentElement) watch.observe(e, { childList: true });
    return () => {
      watch.disconnect();
      html.removeAttribute('data-full');
      for (const e of made) e.inert = false;
      made = [];
    };
  }, [full]);

  useEffect(() => {
    if (full || !focusButton.current) return;
    focusButton.current = false;
    room.current?.querySelector<HTMLElement>('[data-full-screen]')?.focus();
  }, [full]);

  // Escape in the bubble phase, after the dropdowns' own listener, which marks the key it used; one press closes one thing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const closes = escapeCloses(readOpenParts(document));
      if (closes === 'drawer' && drawerNow.current) {
        event.preventDefault();
        drawerNow.current.close();
      } else if (closes === 'full') {
        event.preventDefault();
        focusButton.current = true;
        setFull(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const value = useMemo(() => ({ full, setFull }), [full]);
  const slot = useMemo(() => ({ drawer, place }), [drawer]);
  return (
    <RoomContext value={value}>
      <DrawerSlotContext value={slot}>
        <div ref={room} className="map-room" {...(full ? { 'data-full': '' } : {})}>
          {children}
        </div>
      </DrawerSlotContext>
    </RoomContext>
  );
}

/**
 * A map's toolbar, in the order the keyboard and a screen reader take it: `start`, the lead (the counts, or what the
 * map measures, which carries the class `toolbar-lead`), the choices, what follows them (`after`, a row of its own
 * that spans the toolbar), then `end`. On the page the stylesheet puts the start, the lead and the end in the first row
 * and the choices in the second; in full screen the choices come first, then the lead and the end, and what follows
 * the choices keeps a row of its own in both.
 */
export function ToolbarFrame({
  start,
  lead,
  after,
  end,
  children,
}: {
  readonly start?: ReactNode;
  readonly lead?: ReactNode;
  readonly after?: ReactNode;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="map-toolbar" {...(start ? { 'data-start': '' } : {})}>
      {start ? <div className="toolbar-start">{start}</div> : null}
      {lead}
      <div className="map-controls">{children}</div>
      {after}
      {end ? <div className="toolbar-end">{end}</div> : null}
    </div>
  );
}

/** Four arrows pointing out: the room fills the window. */
const ENTER = 'M9.5 2.25 H13.75 V6.5 M13.75 2.25 L9.25 6.75 M6.5 13.75 H2.25 V9.5 M2.25 13.75 L6.75 9.25';
/** Four arrows pointing in: the room goes back into the page. */
const LEAVE = 'M13.75 6.5 H9.5 V2.25 M9.5 6.5 L14 2 M2.25 9.5 H6.5 V13.75 M6.5 9.5 L2 14';

/**
 * Full screen, the first of the toolbar's choices, where the open drawer never covers it. Its name stays `Full screen`
 * with `aria-pressed` saying whether it is on; its arrows point out while it is off and in while it is on.
 */
export function FullScreenButton() {
  const { full, setFull } = useRoom();
  return (
    <button type="button" className="tool-button map-full" data-full-screen="" aria-pressed={full} aria-label="Full screen" title="Full screen" onClick={() => setFull(!full)}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
        <path d={full ? LEAVE : ENTER} />
      </svg>
    </button>
  );
}
