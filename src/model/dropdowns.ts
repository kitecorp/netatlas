/**
 * Where a press lands, seen from one open dropdown: inside its list, on its own summary, on the map's empty ground, on
 * a workload's box, on another control (a button, a link, a summary or a field), or anywhere else.
 */
export type PressTarget = 'inside' | 'own-summary' | 'map-ground' | 'box' | 'control' | 'elsewhere';

export interface PressOutcome {
  /** The dropdown closes. */
  readonly close: boolean;
  /** The press goes no further: nothing under it acts, so no drag of the map starts. */
  readonly stop: boolean;
  /** The focus goes back to the dropdown's summary. */
  readonly focusSummary: boolean;
}

const LEFT_AS_IT_IS: PressOutcome = { close: false, stop: false, focusSummary: false };
const CLOSES_AND_ACTS: PressOutcome = { close: true, stop: false, focusSummary: false };

/**
 * What a press does to an open dropdown. Inside it, and on its own summary, the browser acts as it always did. On the
 * map's empty ground the press only closes it: a drag there would move the map, so it stops, and the focus that was in
 * the list goes back to its summary rather than to nothing. Anywhere else the dropdown closes and the press still acts,
 * so a box opens its panel and a control does what it does, in one press.
 */
export function outsidePress(target: PressTarget, focusInside: boolean): PressOutcome {
  switch (target) {
    case 'inside':
    case 'own-summary':
      return LEFT_AS_IT_IS;
    case 'map-ground':
      return { close: true, stop: true, focusSummary: focusInside };
    case 'box':
    case 'control':
    case 'elsewhere':
      return CLOSES_AND_ACTS;
  }
}
