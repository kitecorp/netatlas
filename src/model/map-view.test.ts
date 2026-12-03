import { describe, expect, it } from 'vitest';
import { startingView } from './map-view';

describe('startingView', () => {
  // A map with no line is boxes in namespaces, which the Grid lists more densely; a remembered view always wins.
  it('starts in the Map when the map has a line and in the Grid when it has none, unless a view is remembered', () => {
    expect([startingView(undefined, true), startingView(undefined, false), startingView('grid', true), startingView('map', false)]).toStrictEqual(['map', 'grid', 'grid', 'map']);
  });
});
