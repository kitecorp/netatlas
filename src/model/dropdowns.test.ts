import { expect, it } from 'vitest';
import { outsidePress, type PressOutcome, type PressTarget } from './dropdowns';

/** The dropdown stays as it is, and the press goes on to what it landed on. */
const LEFT_AS_IT_IS: PressOutcome = { close: false, stop: false, focusSummary: false };

/** The dropdown closes, and the press still acts on what it landed on. */
const CLOSES_AND_ACTS: PressOutcome = { close: true, stop: false, focusSummary: false };

it.each<[string, PressTarget, boolean, PressOutcome]>([
  ['a press inside the open dropdown leaves it open', 'inside', true, LEFT_AS_IT_IS],
  // The summary closes its own dropdown, as the browser does today.
  ['a press on its own summary is left to the browser', 'own-summary', true, LEFT_AS_IT_IS],
  // On the empty ground the press only closes it: no drag of the map starts, and the focus goes back to the summary.
  ["a press on the map's empty ground closes it, stops there, and gives the focus back to its summary", 'map-ground', true, { close: true, stop: true, focusSummary: true }],
  ["a press on the map's empty ground with the focus outside the dropdown closes it and stops there", 'map-ground', false, { close: true, stop: true, focusSummary: false }],
  ["a press on a workload's box closes it, and the box opens its panel", 'box', true, CLOSES_AND_ACTS],
  ['a press on another control closes it, and the control acts', 'control', true, CLOSES_AND_ACTS],
  ['a press anywhere else closes it', 'elsewhere', true, CLOSES_AND_ACTS],
])('outsidePress %#: %s', (_name, target, focusInside, expected) => {
  expect(outsidePress(target, focusInside)).toStrictEqual(expected);
});
