// The Ways in section of a workload's panel on the map: the same lines, notes and empty sentence as its Ways in tab, as
// strings and numbers only, so the page hands the panel no way and no object of the cluster.
import { firstAddressThere, waitingForAddress } from './address-words';
import { lineText, linesTo, waysInCount, waysInText } from './exposure';
import { waysInTab } from './exposure-page';
import type { WayInLine, WaysIn } from './exposure-types';
import { workloadHref, type WorkloadAddress } from './workloads-page';

/** One line of the section: its words, what it goes through under them, and its ports or `cannot tell` beside them. */
export interface PanelWayInLine {
  readonly key: string;
  readonly text: string;
  /** A host and path, which the panel sets in monospace; else the way's address or object. */
  readonly host: boolean;
  readonly note: string;
  readonly rule: string;
  readonly sure: boolean;
}

export interface PanelWaysIn {
  /** The heading's count in words, as the Workloads list and the Summary card give it (`2 or more`, `cannot tell`). */
  readonly count: string;
  readonly notes: readonly string[];
  readonly lines: readonly PanelWayInLine[];
  readonly empty: string | null;
  /** The workload's Ways in tab, linked only under lines. */
  readonly href: string | null;
}

/** The names of the short line drawn beside each line, read by a screen reader and by the journeys alike. */
export const WAY_IN_LINE = 'Way in';
export const WAY_IN_CANNOT_TELL_LINE = 'Way in, cannot tell';

/** The link that ends the section, as the Findings group ends with every finding of the workload. */
export const allWaysInText = (name: string): string => `All ways in of ${name}`;

/**
 * Under a host line, the way and the line's first address that is there only, since the note is one line; `no address
 * yet` only where the line is waiting for every address it has. A line is at the address of the server, listener or TLS
 * host it is on, which may differ from its way's. A line with no host already shows the address as its text, so its
 * note names only the way; where that text is the way itself, the note would repeat it.
 */
function noteOf(line: WayInLine): string {
  const { address } = line;
  const { object } = line.way;
  if (line.host === null) return address.length ? `through ${object}` : '';
  if (!address.length) return `through ${object}`;
  return waitingForAddress(address) ? `through ${object}; no address yet` : `through ${object}, at ${firstAddressThere(address)}`;
}

function panelLine(line: WayInLine): PanelWayInLine {
  return {
    // One way gives a workload one line per host and path, or one line with no host.
    key: line.host === null ? line.way.id : `${line.way.id} ${line.host}`,
    text: lineText(line),
    host: line.host !== null,
    note: noteOf(line),
    // Ports beside a line netatlas is not sure of would read as a sure way in; why it cannot tell is in the way's notes.
    rule: line.sure ? line.ports.join(', ') : 'cannot tell',
    sure: line.sure,
  };
}

/**
 * A workload's ways in for its panel. The count is the Workloads list's, in words, so one workload never reads two
 * counts on two pages: lines netatlas is not sure of make it `or more` or `cannot tell`, never a number they would raise.
 */
export function panelWaysIn(ways: WaysIn, cluster: string, w: WorkloadAddress & { readonly id: string }): PanelWaysIn {
  const lines = linesTo(ways, w.id).map(panelLine);
  // The tab's sentences, so the tab and the panel never say different things about the same workload.
  const tab = waysInTab(ways, w.id, w.name);
  return {
    count: waysInText(waysInCount(ways, w.id)),
    notes: tab.notes,
    lines,
    empty: lines.length ? null : tab.empty,
    href: lines.length ? workloadHref(cluster, w, 'ways-in') : null,
  };
}
