import { expect, it } from 'vitest';
import { menuShown } from './menu';

// With no choice made the menu shows on a window wide enough for it beside the page (784 px or more) and folds on a
// narrower one; a choice the person made holds at every width.
it('shows the menu on a wide window until it is folded, and on a narrow one only once it is opened', () => {
  expect([menuShown('auto', true), menuShown('auto', false), menuShown('collapsed', true), menuShown('expanded', false)]).toStrictEqual([true, false, false, true]);
});
