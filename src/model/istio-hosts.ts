// Istio's host matching and exportTo, shared by the outbound model and the Istio ways in, so that both
// read a host and a visibility the same way Istio does.

/**
 * Whether host `n` is a subset of host pattern `o`, as Istio's host.Name.SubsetOf (pkg/config/host/name.go:64-87):
 * `*.x` covers `a.x` and `*.b.x`, `*fonts.example` covers `fonts.example`, `*` covers every host, an exact
 * host covers only itself and never a wildcard. Only when both are wildcards does the length count.
 */
export function hostSubsetOf(n: string, o: string): boolean {
  const nWild = n.startsWith('*'), oWild = o.startsWith('*');
  if (nWild) return oWild && n.length >= o.length && n.slice(1).endsWith(o.slice(1));
  if (oWild) return n.endsWith(o.slice(1));
  return n === o;
}

/** Istio's host.Name.Matches: a Gateway's server host and a VirtualService's host match when either covers the other. */
export function hostsMatch(a: string, b: string): boolean {
  return hostSubsetOf(a, b) || hostSubsetOf(b, a);
}

/**
 * Whether an object of namespace `own` is visible to `namespace` by its exportTo. An empty or absent list takes
 * the mesh's default, else every namespace.
 */
export function exportedTo(exportTo: readonly string[] | undefined, own: string, namespace: string, meshDefault: readonly string[] | undefined): boolean {
  const list = exportTo?.length ? exportTo : meshDefault?.length ? meshDefault : ['*'];
  // `.` is the object's own namespace and `~` none, so `~` matches nothing here.
  return list.some((x) => x === '*' || x === namespace || (x === '.' && own === namespace));
}
