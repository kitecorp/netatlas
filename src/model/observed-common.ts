// What observed.ts shares with the map's lines (flow.ts), the panel's detail (graph.ts) and Outbound's rows
// (outbound.ts): the marks of a call Kubescape saw and their words, a line, an address outside the cluster, how its
// names compare and are shown and the name seen for it, where the time a record still learning ends is written, and
// the address of a suggestion's page. observed.ts imports graph.ts, and flow.ts through traffic-flow.ts, so neither
// can import it without a circle; this module imports none of them.

/** What the Traffic view and a call Kubescape saw both say of a call no policy covers (MARK_WORDS, OBSERVED_WORDS). */
export const UNCOVERED_WORDS = 'covered by no policy';

/** How a call Kubescape saw compares with the policies now: the Traffic view's four marks for a seen call. */
export type ObservedMark = 'allowed' | 'uncovered' | 'refused' | 'not-evaluated';

/** What each mark adds to a line's words; an allowed call adds nothing. `not evaluated` is the board's word. */
export const OBSERVED_WORDS: Readonly<Record<ObservedMark, string | undefined>> = {
  allowed: undefined,
  uncovered: UNCOVERED_WORDS,
  refused: 'now refused',
  'not-evaluated': 'not evaluated',
};

/** `one of 2 workloads with these labels`: a call Kubescape wrote with a selector that several running workloads match. */
export const oneOfWorkloads = (n: number): string => `one of ${n} workloads with these labels`;

/** One call the map draws: `to` is a workload id or the Internet node's (`OUTSIDE`); `oneOf` is how many workloads the selector Kubescape wrote matches. */
export interface ObservedLine {
  readonly from: string;
  readonly to: string;
  readonly protocol: string;
  readonly port: number;
  readonly mark: ObservedMark;
  readonly oneOf: number;
}

/** An address outside the cluster that workloads called on one port, with the names Kubescape saw looked up for it on that port. */
export interface OutsideDestination {
  readonly address: string;
  readonly protocol: string;
  readonly port: number;
  readonly names: readonly string[];
  /** The callers by id; `learning` while Kubescape still learns the caller. */
  readonly callers: readonly { readonly id: string; readonly learning: boolean }[];
}

/** What the view puts the time in place of, in the reader's own zone, in the sentence of a record still learning. */
export const UNTIL = '{until}';

/** Kubescape's word for a record it has not finished, said of a container and of a workload that called a destination. */
export const STILL_LEARNING = 'still learning';

/** Names compare without the trailing dot and without case, and are shown through nameText. */
export const nameKey = (name: string): string => name.replace(/\.$/, '').toLowerCase();

/**
 * A name Kubescape recorded, as a person reads or hears it. Kubescape records a full DNS name with its final dot, and
 * in a sentence that dot reads as the sentence's end. A name that is only a dot has nothing else to show, so it keeps
 * it. The record, its keys and anything written into a policy keep the name as recorded.
 */
export const nameText = (name: string): string => (name.length > 1 && name.endsWith('.') ? name.slice(0, -1) : name);

/** An address by the first name Kubescape saw for it, else by itself: `outside-http.example (172.18.0.3)`. */
export const addressText = (address: string, names: readonly string[]): string => (names[0] === undefined ? address : `${nameText(names[0])} (${address})`);

/** `Kubescape saw the name outside-http.example for this address`, said beside an address in the panel, Outbound and a suggested policy's rules. */
export const sawTheNameText = (name: string): string => `Kubescape saw the name ${nameText(name)} for this address`;

/**
 * The page of the NetworkPolicy Kubescape suggests for one workload, which the panel, the open sentence and the Policies
 * view link. The kind is written in lower case, as Kubescape names the suggestion `<lower-case kind>-<name>`. It lives
 * here, with no import, because the Policies view's model reads observed.ts, which imports graph.ts.
 */
export const suggestionHref = (cluster: string, w: { readonly namespace: string; readonly kind: string; readonly name: string }): string =>
  `/policies/${encodeURIComponent(cluster)}/${encodeURIComponent(w.namespace)}/suggested/${encodeURIComponent(w.kind.toLowerCase())}/${encodeURIComponent(w.name)}`;
