import { isRecord } from '@/model/is-record';
import type { NotServed } from '@/model/types';

/** An API group as `/apis` lists it: its name and the versions the cluster serves it at. */
export interface ServedGroup {
  readonly name: string;
  readonly versions: readonly string[];
}

/** The kinds an APIResourceList names. A subresource is listed as `<kind>/<subresource>` and is no kind of its own. */
export function listedResources(body: unknown): readonly string[] {
  const resources = isRecord(body) && Array.isArray(body.resources) ? (body.resources as unknown[]) : [];
  return resources.flatMap((r) => (isRecord(r) && typeof r.name === 'string' && !r.name.includes('/') ? [r.name] : []));
}

/**
 * Why netatlas cannot read a kind at the one version it reads, or null when it can. A group may serve one of its kinds
 * only at an older version than the rest (Gateway API releases before 1.5 serve TLSRoute at v1alpha2 beside the others
 * at v1): such a kind is there, and netatlas cannot read it, which a page must not call not installed. `listed` holds
 * the kinds of each `<group>/<version>` the cluster was asked for. A kind read at v2 (Cilium's) that its group serves
 * without v2 is read as not installed, as a Cilium too old to read is.
 */
export function notServedOf(
  w: { readonly group: string; readonly version: string; readonly resource: string },
  groups: readonly ServedGroup[],
  listed: ReadonlyMap<string, readonly string[]>,
): NotServed | null {
  const versions = groups.find((g) => g.name === w.group)?.versions;
  if (!versions) return 'not-installed';
  const elsewhere: NotServed = w.version === 'v1' ? 'no-v1' : 'not-installed';
  if (!versions.includes(w.version)) return elsewhere;
  const lists = (version: string) => listed.get(`${w.group}/${version}`)?.includes(w.resource) ?? false;
  if (lists(w.version)) return null;
  return versions.some((v) => v !== w.version && lists(v)) ? elsewhere : 'not-installed';
}
