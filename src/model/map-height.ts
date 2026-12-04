import { MAP_PADDING } from './pack';

/** A caller, the line to what it calls with its label, and that box, at 100%: a canvas is never a thinner strip. */
export const MIN_HEIGHT = 360;
/** A box's name is 12 px at 100%, so at this zoom it is drawn at 11 px, the least a person reads without zooming. */
export const READABLE = 11 / 12;
/** So low that any cluster's whole map fits its canvas when asked to, however small that makes it. */
export const MIN_ZOOM = 0.001;

/**
 * How a map starts. `width` fits the map's whole width, however small that makes its names. `readable`, how the Policy
 * map and the Traffic map start, never goes under READABLE, and what does not fit is reached by scrolling the page or
 * moving the map; the Traffic map puts alike workloads in rows to need less of that.
 */
export type Fit = 'width' | 'readable';

/**
 * The zoom a map starts at in a canvas `boxWidth` wide: the map's width fitted inside its padding, never above 100%.
 * In full screen the room's height is fitted too, since the page does not scroll there.
 */
export function startZoom(fit: Fit, boxWidth: number, mapWidth: number, full?: { readonly boxHeight: number; readonly mapHeight: number }): number {
  if (mapWidth <= 0) return 1;
  const across = (boxWidth - 2 * MAP_PADDING) / mapWidth;
  const down = full && full.mapHeight > 0 ? (full.boxHeight - 2 * MAP_PADDING) / full.mapHeight : Infinity;
  return Math.max(fit === 'readable' ? READABLE : MIN_ZOOM, Math.min(1, across, down));
}

/** The canvas's height on the page: the map at its zoom with its padding above and below, in whole pixels. */
export function canvasHeight(zoom: number, mapHeight: number): number {
  return Math.max(MIN_HEIGHT, Math.ceil(mapHeight * zoom + 2 * MAP_PADDING));
}

/**
 * The width the map is packed for. In full screen the map starts at READABLE, so it is packed for the width the
 * canvas shows at that zoom.
 */
export function packWidth(boxWidth: number, full: boolean): number {
  return Math.floor(full ? (boxWidth - 2 * MAP_PADDING) / READABLE : boxWidth - 2 * MAP_PADDING);
}

/**
 * canvasHeight(startZoom(fit, width, map.width), map.height) written as CSS, so the server sets the canvas's height
 * before any script has measured the canvas, and nothing under the map moves when the browser draws it. The map box is
 * a size container (src/app/styles/map.css), so `100cqw` is its width, the one the browser measures. The CSS leaves out
 * canvasHeight's ceiling, so a browser without CSS `round()` still reads it: the two differ by under a pixel.
 */
export function fittedHeightCss(fit: Fit, map: { readonly width: number; readonly height: number }): string {
  if (map.width <= 0) return `${canvasHeight(1, map.height)}px`;
  const least = map.height * (fit === 'readable' ? READABLE : MIN_ZOOM);
  const scaled = `(100cqw - ${2 * MAP_PADDING}px) * ${map.height / map.width}`;
  return `max(${MIN_HEIGHT}px, calc(clamp(${least}px, ${scaled}, ${map.height}px) + ${2 * MAP_PADDING}px))`;
}
