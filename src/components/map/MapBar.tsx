'use client';

import { useReactFlow } from '@xyflow/react';
import { MIN_ZOOM } from '@/model/map-height';
import { MAP_PADDING } from '@/model/pack';

export interface MapBarProps {
  /** The id of Zoom In, the bar's first control, where Skip the map puts the focus. */
  readonly zoomInId: string;
  /** Whether the minimap is shown, and the id of what shows it. */
  readonly minimap: boolean;
  readonly minimapId: string;
  readonly onMinimap: () => void;
  /** The person moved the map from its starting place, so a change of the canvas's size must not put it back. */
  readonly onMoved: () => void;
}

/** Fit View's room, as the starting place keeps it, and never larger than 100%. */
const FIT_ALL = { padding: { top: `${MAP_PADDING}px`, right: `${MAP_PADDING}px`, bottom: `${MAP_PADDING}px`, left: `${MAP_PADDING}px` }, minZoom: MIN_ZOOM, maxZoom: 1 } as const;

/**
 * The map's buttons and the library's credit, in a bar under the canvas. React Flow can place its own buttons and
 * credit only over the canvas's corners, where they covered boxes at the start; here they cover nothing. The zoom
 * buttons keep React Flow's names, which people and journeys already know them by.
 */
export function MapBar({ zoomInId, minimap, minimapId, onMinimap, onMoved }: MapBarProps) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const act = (move: () => Promise<boolean>) => () => {
    onMoved();
    void move();
  };
  return (
    <div className="map-bar">
      <div className="map-bar-zoom">
        <button type="button" id={zoomInId} className="map-bar-icon" aria-label="Zoom In" title="Zoom In" onClick={act(() => zoomIn())}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
        <button type="button" className="map-bar-icon" aria-label="Zoom Out" title="Zoom Out" onClick={act(() => zoomOut())}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M3 8h10" />
          </svg>
        </button>
        <button type="button" className="map-bar-icon" aria-label="Fit View" title="Fit View" onClick={act(() => fitView(FIT_ALL))}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
          </svg>
        </button>
      </div>
      <button type="button" className="map-bar-button" aria-pressed={minimap} aria-controls={minimapId} onClick={onMinimap}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
          <rect x="8.25" y="8.25" width="4" height="3" rx="0.5" />
        </svg>
        Minimap
      </button>
      {/* The library's credit, which React Flow draws over the canvas's corner, is hidden there and given here instead. */}
      <a className="map-bar-credit" href="https://reactflow.dev" target="_blank" rel="noopener noreferrer">
        React Flow
      </a>
    </div>
  );
}
