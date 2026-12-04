// What Kubescape's node agent saw a container do while it learned it, read from the container's profile: the programs
// it ran, the files it opened, its system calls, its Linux capabilities and its HTTP endpoints. The node agent records
// only while it learns a container, and an install may not record some lists at all, so an empty list is said to be one
// netatlas cannot read as none.
import { strings } from './findings-details';
import { count } from './format';
import { field, isRecord, text } from './is-record';
import { COMPLETED, LEARNING, learnsUntil, notRecordedSentence, UNTIL, windowOf } from './observed';
import { PROFILE_TOO_LARGE, type ProfileRecord } from './profiles';
import { firstValue } from './span';

/** One entry of a list: its name, and what goes with it (a program's arguments, a file's flags), empty when nothing does. */
export interface BehaviourItem {
  readonly text: string;
  readonly detail: string;
}

/** Each list in the order Kubescape wrote it. */
export interface Behaviour {
  readonly programs: readonly BehaviourItem[];
  readonly files: readonly BehaviourItem[];
  readonly syscalls: readonly BehaviourItem[];
  readonly capabilities: readonly BehaviourItem[];
  readonly endpoints: readonly BehaviourItem[];
}

export type BehaviourRead = { readonly kind: 'read'; readonly behaviour: Behaviour } | { readonly kind: 'unreadable'; readonly reason: string };

type ListRead = readonly BehaviourItem[] | { readonly reason: string };

/** A spec's list, which Kubescape writes as null when it holds nothing, each entry read by `item` or failing with its reason. */
function readList(spec: unknown, key: string, item: (entry: unknown) => BehaviourItem | null, reason: string): ListRead {
  const list = field(spec, key) ?? [];
  if (!Array.isArray(list)) return { reason: `its spec.${key} is not a list` };
  const items: BehaviourItem[] = [];
  for (const entry of list) {
    const read = item(entry);
    if (!read) return { reason };
    items.push(read);
  }
  return items;
}

/**
 * A program or a file: its path, which a wildcard of Kubescape's may stand in, as written. Storage's type leaves an
 * empty path out (omitempty), and an older node agent may write a program without one: it is listed by its arguments
 * under `withoutPath`, so the rest of the record is still shown. A file without a path names nothing, so it has none.
 */
const pathEntry =
  (detailKey: string, separator: string, withoutPath: string | null) =>
  (entry: unknown): BehaviourItem | null => {
    if (!isRecord(entry)) return null;
    const path = text(entry.path) ?? withoutPath;
    return path === null ? null : { text: path, detail: strings(entry[detailKey]).join(separator) };
  };

const nameEntry = (entry: unknown): BehaviourItem | null => (typeof entry === 'string' ? { text: entry, detail: '' } : null);

function endpointEntry(entry: unknown): BehaviourItem | null {
  if (!isRecord(entry)) return null;
  // Kubescape's type leaves out an empty endpoint and an empty direction (omitempty), so either may be absent.
  const endpoint = typeof entry.endpoint === 'string' ? entry.endpoint : '';
  const direction = typeof entry.direction === 'string' ? entry.direction : '';
  return { text: endpoint, detail: [strings(entry.methods).join(', '), direction].filter(Boolean).join(' · ') };
}

/** A container profile as a GET answers it, read into its lists, or why it cannot be. */
export function readBehaviour(item: unknown): BehaviourRead {
  if (!isRecord(item)) return { kind: 'unreadable', reason: 'it is not an object' };
  const spec = item.spec;
  // A body that holds no lists at all is not a record of a container that did nothing.
  if (!isRecord(spec)) return { kind: 'unreadable', reason: 'it has no spec' };
  const lists = {
    programs: readList(spec, 'execs', pathEntry('args', ' ', 'no path recorded'), 'its execs list holds an entry that is not an object'),
    files: readList(spec, 'opens', pathEntry('flags', ', ', null), 'its opens list holds an entry without a path'),
    syscalls: readList(spec, 'syscalls', nameEntry, 'its syscalls list holds a name that is not text'),
    capabilities: readList(spec, 'capabilities', nameEntry, 'its capabilities list holds a name that is not text'),
    endpoints: readList(spec, 'endpoints', endpointEntry, 'its endpoints list holds an entry that is not an object'),
  };
  for (const list of Object.values(lists)) if ('reason' in list) return { kind: 'unreadable', reason: list.reason };
  // Every list read: the loop above returned on the first that did not.
  return { kind: 'read', behaviour: lists as Behaviour };
}

/** How many items of a list a card shows before `Show the other <n>`: a container may open thousands of files. */
export const SHOWN_AT_ONCE = 50;

/**
 * How many items of a list a card sends to the browser, shown and held together: a record near the read limit holds
 * tens of thousands, each sent in the page and again in its payload. A search finds the others.
 */
export const SENT_AT_ONCE = 500;

export interface BehaviourList {
  readonly title: string;
  /** `16 files`, or with a search `2 of 3 programs`; null for an empty list. */
  readonly line: string | null;
  readonly shown: readonly BehaviourItem[];
  /** The matches after SHOWN_AT_ONCE, up to SENT_AT_ONCE in all, behind `more`. */
  readonly held: readonly BehaviourItem[];
  /** `Show the other 450`; null when nothing is held back. */
  readonly more: string | null;
  /** `and 100 more: search to find them.`, after the held items, for the matches not sent; null when every match is sent. */
  readonly beyond: string | null;
  /** Why the list is empty, said so that it never reads as none; null for a list that holds anything. */
  readonly empty: string | null;
  /** Shown as one line of names separated by commas: a system call or a capability is a short word with no detail. */
  readonly joined: boolean;
}

interface ListKind {
  readonly key: keyof Behaviour;
  readonly title: string;
  readonly one: string;
  readonly many: string;
  readonly joined: boolean;
  /** The words of the empty list's sentence; null for a list the card leaves out when it is empty. */
  readonly empty: { readonly noun: string; readonly verb: string } | null;
}

// Programs it ran is said empty the same way as the others: a record that started after its container may miss the
// programs the container started with. HTTP endpoints are listed only when the record holds any: netatlas does not know
// which installs record them, so an empty list there would say nothing.
const LISTS: readonly ListKind[] = [
  { key: 'programs', title: 'Programs it ran', one: 'program', many: 'programs', joined: false, empty: { noun: 'programs', verb: 'ran none' } },
  { key: 'files', title: 'Files it opened', one: 'file', many: 'files', joined: false, empty: { noun: 'opened files', verb: 'opened none' } },
  { key: 'syscalls', title: 'System calls', one: 'system call', many: 'system calls', joined: true, empty: { noun: 'system calls', verb: 'made none' } },
  { key: 'capabilities', title: 'Linux capabilities it used', one: 'capability', many: 'capabilities', joined: true, empty: { noun: 'Linux capabilities', verb: 'used none' } },
  { key: 'endpoints', title: 'HTTP endpoints', one: 'endpoint', many: 'endpoints', joined: false, empty: null },
];

/** A card's lists, each filtered by `query`, which matches an item's text or detail without regard to case. */
export function behaviourLists(b: Behaviour, query: string): readonly BehaviourList[] {
  const q = query.toLowerCase();
  const holds = (i: BehaviourItem) => i.text.toLowerCase().includes(q) || i.detail.toLowerCase().includes(q);
  return LISTS.flatMap((kind): BehaviourList[] => {
    const all = b[kind.key];
    if (!all.length && !kind.empty) return [];
    const matched = q ? all.filter(holds) : all;
    const total = count(all.length, kind.one, kind.many);
    const held = matched.slice(SHOWN_AT_ONCE, SENT_AT_ONCE);
    const notSent = matched.length - SENT_AT_ONCE;
    return [
      {
        title: kind.title,
        line: all.length === 0 ? null : q ? `${matched.length} of ${total}` : total,
        shown: matched.slice(0, SHOWN_AT_ONCE),
        held,
        more: held.length ? `Show the other ${held.length}` : null,
        beyond: notSent > 0 ? `and ${notSent} more: search to find them.` : null,
        empty:
          all.length === 0 && kind.empty
            ? `Kubescape's record holds no ${kind.empty.noun}. netatlas cannot tell whether the container ${kind.empty.verb} or this install does not record them.`
            : null,
        joined: kind.joined,
      },
    ];
  });
}

/** A card's search from the address: `in`, the container whose card it filters, and `q`, each trimmed. */
export function behaviourSearch(params: Readonly<Record<string, string | string[] | undefined>>): { readonly container: string | null; readonly query: string } {
  return { container: firstValue(params.in)?.trim() || null, query: firstValue(params.q)?.trim() ?? '' };
}

/** What a card says of another record of its container that the poll could not read, in the words of `notRecordedSentence`. */
const otherRecordSentence = (container: string, reason: string): string =>
  reason === PROFILE_TOO_LARGE
    ? `Kubescape holds another record of ${container}, which is ${PROFILE_TOO_LARGE}.`
    : `Kubescape holds another record of ${container} that netatlas cannot read: ${reason}.`;

/** The state of a container's records that were read, in one sentence, with the time a record still learning ends. */
function recordsSentence(container: string, profiles: readonly ProfileRecord[], lists: boolean): { readonly sentence: string; readonly until: string | null } {
  const said = (sentence: string) => ({ sentence, until: null });
  const learning = profiles.filter((p) => LEARNING.has(p.status));
  // With no lists under the card, the sentence does not point at them.
  if (learning.length) return { sentence: `Still learning until about ${UNTIL}${lists ? ': below is what Kubescape saw so far' : ''}.`, until: learnsUntil(learning) };
  const ended = profiles.find((p) => p.status !== COMPLETED);
  if (ended) return said(notRecordedSentence({ container, word: ended.status }));
  if (profiles.some((p) => p.completion === 'partial')) return said(`Kubescape started watching after ${container} was already running: what it did before then is not here.`);
  // The node agent writes the completion and the learning period on every record; without them netatlas says no more than it knows.
  if (profiles.some((p) => p.completion === null)) return said(`Kubescape's record does not say whether it watched ${container} from its start.`);
  const period = windowOf(profiles);
  return said(`Kubescape watched ${container} from its start${period ? ` for ${period}` : ''}.`);
}

/**
 * The sentence at the top of a container's card, from its current profiles, with UNTIL where the page writes the time a
 * record still learning ends. A container that runs two versions during a rollout has a profile of each, so its states
 * are taken in the order the panel takes an Istio container's: one still learning makes the card still learning, then
 * one that ended otherwise names Kubescape's word for it. A card speaks of the records it shows: another record the
 * poll could not read (`unreadable`, its reason) is said apart in `also`, and alone it is the card's sentence. `lists`:
 * whether the card shows the lists of its records.
 */
export function containerSentence(
  container: string,
  profiles: readonly ProfileRecord[],
  unreadable: string | null,
  lists: boolean,
): { readonly sentence: string; readonly until: string | null; readonly also: string | null } {
  if (!profiles.length) return { sentence: notRecordedSentence(unreadable === null ? { container, word: null } : { container, word: null, unreadable }), until: null, also: null };
  return { ...recordsSentence(container, profiles, lists), also: unreadable === null ? null : otherRecordSentence(container, unreadable) };
}

/** What a card says while Kubescape is not answering: its sentence is from the last read, and its lists are not asked for. */
export const listsNotRead = (container: string): string => `netatlas reads what ${container} ran and opened again once Kubescape answers.`;

/**
 * Why a card does not show the lists of a profile it asked for, said of the container, by what asking for it gave
 * (`ProfileDetails` other than read). `reason`: the one an unavailable or unreadable answer gives.
 */
export function profileNotShown(kind: 'too-large' | 'forbidden' | 'gone' | 'unavailable' | 'unreadable', container: string, reason: string | null): string {
  switch (kind) {
    case 'too-large':
      return notRecordedSentence({ container, word: null, unreadable: PROFILE_TOO_LARGE });
    case 'forbidden':
      return `netatlas may not read Kubescape's record of ${container}.`;
    case 'gone':
      return `Kubescape's record of ${container} was removed after netatlas listed it.`;
    case 'unavailable':
      return `netatlas could not get Kubescape's record of ${container}${reason ? `: ${reason}` : ''}.`;
    case 'unreadable':
      return notRecordedSentence({ container, word: null, unreadable: reason ?? '' });
  }
}

/** A container the workload's pods run, with its current profiles and why one of them could not be read (`containerRecords`). */
export interface ContainerEntry {
  readonly container: string;
  readonly profiles: readonly ProfileRecord[];
  readonly unreadable: string | null;
}

/** One card of the Behaviour tab: a container, or one of its current records where a rollout left it two, each named apart. */
export interface BehaviourCard {
  /** Unique among the cards: the container, or a profile's uid where the container has a card per record. */
  readonly key: string;
  readonly container: string;
  readonly heading: string;
  readonly profiles: readonly ProfileRecord[];
  readonly unreadable: string | null;
}

/**
 * The cards of the containers, in the pods' order. A container with two current records, one per version during a
 * rollout, gets a card for each, since each holds what its own version did; the second names its pod template. A
 * record the poll could not read is said on the container's first card.
 */
export function behaviourCards(entries: readonly ContainerEntry[]): readonly BehaviourCard[] {
  return entries.flatMap(({ container, profiles, unreadable }): BehaviourCard[] => {
    if (profiles.length < 2) return [{ key: container, container, heading: container, profiles, unreadable }];
    return profiles.map((p, i) => ({
      key: p.uid,
      container,
      heading: i === 0 || p.templateHash === null ? container : `${container}, pod template ${p.templateHash}`,
      profiles: [p],
      unreadable: i === 0 ? unreadable : null,
    }));
  });
}

/** The tab's last line, with the longest learning period of its records as written; empty when none has one. */
export const behaviourLastLine = (period: string): string =>
  `Kubescape records only while it learns a container${period ? `: ${period} from its start` : ''}. What a container did after that is not here.`;

export const BEHAVIOUR_LEAD = "What Kubescape's node agent saw each container do while it learned it.";
