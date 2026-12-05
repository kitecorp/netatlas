import type { TrafficMark } from '@/model/traffic';

/** How a traffic edge is drawn: its line, its label's colour, and its dashes (solid without). */
export interface EdgeLook {
  readonly line: string;
  readonly text: string;
  readonly dash?: string;
}

const IDLE: EdgeLook = { line: 'var(--traffic-idle)', text: 'var(--muted)', dash: '1 7' };
/** An edge the policies were not compared with. */
const GREY: EdgeLook = { line: 'var(--outside-line)', text: 'var(--muted)' };

/**
 * The look of each mark, and `seen`, every edge's look while the comparison is off. One table serves the
 * edges, their arrowheads and the legend, so the three never disagree. The colours are the theme's tokens, which the
 * browser resolves when it paints, so each theme draws its own, also in the HTML the server sends. React Flow names
 * an arrowhead after its colour's text, so one token gives one arrowhead, the same in both themes.
 */
export const TRAFFIC_LOOK: Readonly<Record<TrafficMark | 'seen', EdgeLook>> = {
  seen: { line: 'var(--traffic-seen)', text: 'var(--traffic-seen-text)' },
  allowed: { line: 'var(--traffic-seen)', text: 'var(--traffic-seen-text)' },
  uncovered: { line: 'var(--open)', text: 'var(--open)', dash: '6 6' },
  // Both say "allowed by a policy, no traffic seen"; the label tells 24 hours from the time shown.
  unused: IDLE,
  quiet: IDLE,
  'refused-istio': { line: 'var(--warn-line)', text: 'var(--warn)', dash: '12 4' },
  'refused-network': { line: 'var(--refused)', text: 'var(--refused-text)', dash: '12 4' },
  'answered-denied': { line: 'var(--traffic-denied)', text: 'var(--traffic-denied-text)' },
  outbound: { line: 'var(--link)', text: 'var(--link-hover)' },
  'not-evaluated': GREY,
  // Allowed and idle, so dotted as an idle edge, but grey: nothing was measured to compare.
  'not-measured': { ...GREY, dash: IDLE.dash },
};
