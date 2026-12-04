/** A kind of line the map draws: one per kind of policy, and what Kubescape saw. */
export type LineKind = 'networkpolicy' | 'cilium' | 'istio' | 'observed';

/** Every kind of line with its name, in the order the menu lists them and the address names them. */
export const LINE_KINDS: readonly { readonly kind: LineKind; readonly label: string }[] = [
  { kind: 'networkpolicy', label: 'NetworkPolicy' },
  { kind: 'cilium', label: 'Cilium' },
  { kind: 'istio', label: 'Istio' },
  { kind: 'observed', label: 'Kubescape saw' },
];

/**
 * The kinds the menu lists for a cluster. A cluster that does not serve Cilium's kinds shows no Cilium word, so its
 * kind is left out there; the others are listed in every cluster, as they always were.
 */
export function listedKinds(ciliumServed: boolean): readonly LineKind[] {
  return LINE_KINDS.map((k) => k.kind).filter((kind) => ciliumServed || kind !== 'cilium');
}

/** `Lines: 3 of 4`: a kind the menu does not list is not counted, whether it is on or not. */
export function linesSummary(show: Readonly<Record<LineKind, boolean>>, listed: readonly LineKind[]): string {
  return `Lines: ${listed.filter((kind) => show[kind]).length} of ${listed.length}`;
}

/** The address's `show` after one kind is switched: the listed kinds then on, in the menu's order. */
export function showAfter(show: Readonly<Record<LineKind, boolean>>, listed: readonly LineKind[], toggled: LineKind): string {
  return LINE_KINDS.map((k) => k.kind)
    .filter((kind) => listed.includes(kind) && (kind === toggled ? !show[kind] : show[kind]))
    .join(',');
}
