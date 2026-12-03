import { describe, expect, it } from 'vitest';
import { canvasHeight, packWidth, startZoom } from './map-height';

describe('startZoom', () => {
  // atlas-b's map is 922 px wide. Fitted to a 736 px box it is drawn at about three quarters, which the Traffic map
  // keeps; the Policy map never starts under eleven twelfths, where a 12 px name is drawn at 11 px.
  it('fits the map to the box, and a readable start never goes under eleven twelfths', () => {
    expect(startZoom('width', 736, 922)).toBeCloseTo(0.7462, 4);
    expect(startZoom('readable', 736, 922)).toBeCloseTo(0.9167, 4);
    expect([startZoom('readable', 1168, 922), startZoom('width', 736, 0)]).toStrictEqual([1, 1]);
  });

  // In full screen the map is fitted to the room's height too: a 1289 px tall map in a 448 px tall room.
  it('in full screen fits the height too, and a readable start still never goes under eleven twelfths', () => {
    const full = { boxHeight: 448, mapHeight: 1289 };

    expect(startZoom('width', 1168, 922, full)).toBeCloseTo(0.3103, 4);
    expect(startZoom('readable', 1168, 922, full)).toBeCloseTo(0.9167, 4);
  });
});

describe('canvasHeight', () => {
  // A one-row map at any zoom keeps 360 px, so the canvas is never a strip; a tall map is as tall as it is drawn.
  it('is the drawn map with 24 px above and below, and never under 360 px', () => {
    expect([canvasHeight(1, 156), canvasHeight(11 / 12, 1289), canvasHeight(1, 1289), canvasHeight(1, 0), canvasHeight(startZoom('width', 735.8, 2618), 156)]).toStrictEqual([360, 1230, 1337, 360, 360]);
  });
});

describe('packWidth', () => {
  // In full screen the map starts at eleven twelfths, so it is packed for the width it has at that zoom.
  it('packs for the box less its 24 px each side, and in full screen for that width at eleven twelfths', () => {
    expect([packWidth(1168, false), packWidth(1224, true), packWidth(342, false)]).toStrictEqual([1120, 1282, 294]);
  });
});
