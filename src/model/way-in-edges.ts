// The words of the Policy map's one line from the Internet to a workload that a way in from outside reaches. They come
// from the workload's lines (`linesTo`), so the map, the panel and the Ways in tab never disagree about them.
import { waitingForAddress } from './address-words';
import { firstReachText, lineText } from './exposure';
import type { WayInLine } from './exposure-types';

/** The line's label, its tooltip, its spoken label, and whether it is drawn as a line netatlas cannot tell. */
export interface WayInEdgeText {
  readonly label: string;
  readonly title: string;
  readonly ariaLabel: string;
  readonly cannotTell: boolean;
}

/** A way waiting for its address takes no request from outside today, so its lines draw nothing; the workload's panel lists it. */
const waiting = (line: WayInLine): boolean => waitingForAddress(line.way.address);

/**
 * The line to a workload, `workload` written `<namespace> / <name>` and `name` as the map names its box; null where no
 * line of it is drawn. One sure line makes it solid, labelled with the first reach; with none sure it is the thin grey
 * line, labelled with the first line netatlas cannot tell. An address line holds a comma, so the list is joined by
 * semicolons.
 */
export function wayInEdgeText(lines: readonly WayInLine[], workload: string, name: string): WayInEdgeText | null {
  const drawn = lines.filter((l) => !waiting(l));
  const sure = drawn.filter((l) => l.sure), unsure = drawn.filter((l) => !l.sure);
  const first = firstReachText(drawn);
  const grey = unsure[0];
  const label = first ?? (grey ? `${lineText(grey)}: cannot tell` : null);
  if (label === null) return null;
  const list = [...(sure.length ? [sure.map(lineText).join('; ')] : []), ...(unsure.length ? [`cannot tell: ${unsure.map(lineText).join('; ')}`] : [])].join('; ');
  return {
    label,
    title: `${workload} from outside: ${list}`,
    ariaLabel: `From Internet to ${name}, ways in from outside: ${list}`,
    cannotTell: first === null,
  };
}
