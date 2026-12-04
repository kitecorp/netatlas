// The Loaded side of a container and a workload: the vulnerabilities in packages with a file at a path a container ran
// or opened while Kubescape learned it. kubevuln gives these counts only for a container its node agent watched from the
// start, so a container without them is said to be not known, never 0. It scans such a record while it still learns as
// well as once it completed (kubevuln's adapters/v1/container_profile.go accepts `ready`, the learning status, and the
// operator asks for a scan each time such a record is added or changes), so a container still learning may have counts
// that can still grow, which are said to be so far, or none yet, which it may still get.
import { countsTotal, severityList } from './findings-details';
import { countsCell, NO_COUNTS_TEXT, sumCounts, type ClusterFindings, type ContainerFindings, type FindingsRow, type NamespaceGroup } from './findings';
import type { Counts } from './kubescape';
import type { Learning } from './observed';

export type LoadedSide =
  /** `soFar`: a container summed is still learning, so the counts can still grow. */
  | { readonly kind: 'counts'; readonly counts: Counts; readonly unscanned: readonly string[]; readonly soFar: boolean }
  | { readonly kind: 'learning' }
  | { readonly kind: 'not-known' }
  | { readonly kind: 'not-scanned' }
  | { readonly kind: 'cannot-read' };

type Unknown = 'learning' | 'not-known';

/** Each unknown state's word, and its reason said of a container, of a workload, and once under the Findings table. */
export const LOADED_WORDS: Readonly<Record<Unknown, { readonly word: string; readonly container: string; readonly workload: string; readonly note: string }>> = {
  learning: {
    word: 'not known yet',
    container: 'Kubescape is still learning this container',
    workload: 'Kubescape is still learning a container of this workload',
    note: 'not known yet: Kubescape is still learning a container of the workload.',
  },
  'not-known': {
    word: 'not known',
    container: 'Kubescape gave no loaded counts for this container',
    workload: 'Kubescape gave no loaded counts for a container of this workload',
    note: 'not known: Kubescape gave no loaded counts for a container of the workload.',
  },
};

/** What counts of a container still learning add: the counts are those seen so far. */
const SO_FAR = 'so far';
const SO_FAR_NOTE = `${SO_FAR}: Kubescape is still learning a container of the workload, so its loaded counts can still grow.`;
/** Why a workload's loaded counts are so far, said beside them on its own page. */
export const SO_FAR_REASON = `${SO_FAR}: Kubescape is still learning a container of this workload`;

// kubevuln adds both the profile's execs and its opens to the paths it matches against the paths of each package's files,
// so a program run under another name of the same file is not counted.
export const LOADED_LEGEND =
  'Loaded: vulnerabilities in a package with a file at a path the container ran or opened while Kubescape learned it. A package not used then may still be used later.';

/** What a counted container shows in place of its list of loaded packages when Kubescape gave none: not its Loaded line again. */
export const NO_LOADED_LIST = 'netatlas has no list of loaded packages for this container.';

const isUnknown = (kind: LoadedSide['kind']): kind is Unknown => kind === 'learning' || kind === 'not-known';

/** A container's Loaded side; `learning`: Kubescape still learns it and watched it from its start. */
export function containerLoaded(c: ContainerFindings, learning: boolean): LoadedSide {
  if (c.state.kind !== 'counts') return { kind: c.state.kind };
  const loaded = c.loaded;
  if (loaded?.kind === 'counts') return { kind: 'counts', counts: loaded.counts, unscanned: [], soFar: learning };
  if (loaded?.kind === 'cannot-read') return { kind: 'cannot-read' };
  return { kind: learning ? 'learning' : 'not-known' };
}

/**
 * A workload's Loaded side, over its own containers that have counts. A sum of some containers would read as the
 * workload's whole, so any container without loaded counts makes the workload's unknown: `not known` as soon as one
 * will never get them, since `not known yet` would promise counts that may never come.
 */
export function workloadLoaded(row: FindingsRow, learning: ReadonlySet<string>): LoadedSide {
  const v = row.vulnerabilities;
  if (v.kind !== 'counts') return { kind: v.kind };
  const sides = row.containers.filter((c) => c.state.kind === 'counts').map((c) => containerLoaded(c, learning.has(c.container)));
  if (sides.some((s) => s.kind === 'cannot-read')) return { kind: 'cannot-read' };
  const counted = sides.flatMap((s) => (s.kind === 'counts' ? [s] : []));
  if (counted.length === sides.length) return { kind: 'counts', counts: sumCounts(counted.map((s) => s.counts)), unscanned: v.unscanned, soFar: counted.some((s) => s.soFar) };
  return { kind: sides.some((s) => s.kind === 'not-known') ? 'not-known' : 'learning' };
}

/** Every workload's Loaded side, by its id. */
export const loadedSides = (f: ClusterFindings, learning: Learning): ReadonlyMap<string, LoadedSide> =>
  new Map(f.rows.map((row) => [row.id, workloadLoaded(row, learning.get(row.id) ?? new Set())]));

/** A side's short word when it has no counts. */
const wordOf = (kind: Exclude<LoadedSide['kind'], 'counts'>): string => (isUnknown(kind) ? LOADED_WORDS[kind].word : NO_COUNTS_TEXT[kind]);

/** Counts as a cell writes them: `critical · high`, then `so far` when they can still grow. */
const countsWords = (counts: Counts, soFar: boolean): string => `${countsCell(counts)}${soFar ? ` ${SO_FAR}` : ''}`;

/** A workload's cell in the Findings table: `critical · high`, or the state's short word alone, whose reason is said under the table. */
export const loadedCell = (side: LoadedSide): string => (side.kind === 'counts' ? countsWords(side.counts, side.soFar) : wordOf(side.kind));

/** A namespace row's Loaded cell: its sum, or nothing when it has none (`NamespaceGroup.loaded`). */
export const groupLoadedCell = (loaded: NamespaceGroup['loaded']): string => (loaded ? countsWords(loaded.counts, loaded.soFar) : '');

/** A container's own line: its counts, with why they are so far, or the state's word and its reason. */
export function containerLoadedText(side: LoadedSide): string {
  if (side.kind === 'counts') return side.soFar ? `${countsWords(side.counts, true)}: ${LOADED_WORDS.learning.container}` : countsCell(side.counts);
  return isUnknown(side.kind) ? `${LOADED_WORDS[side.kind].word}: ${LOADED_WORDS[side.kind].container}` : NO_COUNTS_TEXT[side.kind];
}

/** The Findings tab's Loaded figure: read as the Vulnerabilities figure beside it, or the state's word with its reason. */
export function loadedFigure(side: LoadedSide): { readonly value: string; readonly note: string | null } {
  if (side.kind === 'counts') {
    const grades = severityList(side.counts);
    return { value: String(countsTotal(side.counts)), note: side.soFar ? `${grades}; ${SO_FAR_REASON}` : grades };
  }
  return { value: wordOf(side.kind), note: isUnknown(side.kind) ? LOADED_WORDS[side.kind].workload : null };
}

/**
 * The notes under the Findings table for the states its rows hold that a cell gives no reason for, each once: those of a
 * container still learning first, then the one for counts that will not come.
 */
export function loadedNotes(sides: readonly LoadedSide[]): readonly string[] {
  const holds = (kind: Unknown) => sides.some((s) => s.kind === kind);
  return [
    ...(holds('learning') ? [LOADED_WORDS.learning.note] : []),
    ...(sides.some((s) => s.kind === 'counts' && s.soFar) ? [SO_FAR_NOTE] : []),
    ...(holds('not-known') ? [LOADED_WORDS['not-known'].note] : []),
  ];
}

