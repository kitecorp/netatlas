import { READABLE } from './map-height';
import { FRAME_SIDE, packColumns } from './pack';

// A module of its own, with nothing the browser cannot load: the Traffic map compares the rows the server laid out with
// the rows its own width holds, and asks for the page again only when they differ.

/**
 * How many boxes a row of alike workloads holds on a map `mapWidth` wide: the map starts at READABLE, so a row may be as
 * wide as the map at that zoom, less a namespace frame's sides.
 */
export const alikeColumns = (mapWidth: number): number => packColumns(mapWidth / READABLE - 2 * FRAME_SIDE);
