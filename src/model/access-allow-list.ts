// Krane's whitelist.yaml: names a rule leaves out of what it lists, in three scopes, `global` for every rule, `common`
// per rule id, and `cluster` per cluster name and then rule id. Krane's queries compare these names exactly, so netatlas
// does too.
import { isRecord } from './is-record';
import { own, quoted, readYaml, type Refusal, refuse, refusing } from './krane-rules';

export type AllowAttribute = 'whitelist_role_names' | 'whitelist_subject_names' | 'whitelist_namespace_names';
export type AllowAttrs = Readonly<Partial<Record<AllowAttribute, readonly string[]>>>;
export interface AllowList {
  readonly global: AllowAttrs;
  readonly common: Readonly<Record<string, AllowAttrs>>;
  readonly cluster: Readonly<Record<string, Readonly<Record<string, AllowAttrs>>>>;
}

export const NO_ALLOW_LIST: AllowList = { global: {}, common: {}, cluster: {} };

/** No rule netatlas evaluates reads another attribute, so another is refused rather than read as allowing nothing. */
const ATTRIBUTES: readonly AllowAttribute[] = ['whitelist_role_names', 'whitelist_subject_names', 'whitelist_namespace_names'];

const SCOPES: ReadonlySet<string> = new Set(['global', 'common', 'cluster']);

/** Each rule looks up these names for every role and subject it matches, so all scopes together are bounded. */
const MOST_NAMES = 10_000;

const isAttribute = (key: string): key is AllowAttribute => (ATTRIBUTES as readonly string[]).includes(key);

/** A scope's value as a map: YAML reads a key written with nothing under it as null, which holds nothing. */
function mapAt(v: unknown, path: string): Readonly<Record<string, unknown>> {
  if (v === undefined || v === null) return {};
  return isRecord(v) ? v : refuse(`${path} must be a map`);
}

function attrsOf(v: unknown, path: string): AllowAttrs {
  return Object.fromEntries(
    Object.entries(mapAt(v, path)).flatMap(([key, names]) => {
      if (!isAttribute(key)) return refuse(`${path} names ${quoted(key)}, which no rule reads: ${ATTRIBUTES.slice(0, -1).join(', ')} or ${ATTRIBUTES.at(-1)}`);
      if (names === null) return [];
      if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return refuse(`${path}.${key} must be a list of names`);
      return [[key, names]];
    }),
  );
}

/** Each entry of a map, read by `read` under the path of its key. */
const eachOf = <T>(v: unknown, path: string, read: (value: unknown, path: string) => T): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(mapAt(v, path)).map(([key, value]) => [key, read(value, `${path}.${quoted(key)}`)]));

const namesIn = (attrs: AllowAttrs): number => Object.values(attrs).reduce((sum, names) => sum + names.length, 0);

/** How many names the list holds in all its scopes, every cluster's included. */
export function allowListNames(list: AllowList): number {
  const every = [list.global, ...Object.values(list.common), ...Object.values(list.cluster).flatMap((byRule) => Object.values(byRule))];
  return every.reduce((sum, attrs) => sum + namesIn(attrs), 0);
}

/** Reads an allow list in the form of Krane's whitelist.yaml: a map with `rules`, which holds the three scopes. */
export function parseAllowList(source: string): AllowList | Refusal {
  return refusing(() => {
    const value = readYaml(source);
    const rules = isRecord(value) && Object.hasOwn(value, 'rules') ? mapAt(value.rules, 'rules') : refuse("must be a map with rules, as Krane's whitelist.yaml is");
    const other = Object.keys(rules).find((key) => !SCOPES.has(key));
    if (other !== undefined) refuse(`rules names ${quoted(other)}, which is none of global, common and cluster`);
    const global = attrsOf(own(rules, 'global'), 'rules.global');
    const common = eachOf(own(rules, 'common'), 'rules.common', attrsOf);
    const cluster = eachOf(own(rules, 'cluster'), 'rules.cluster', (v, path) => eachOf(v, path, attrsOf));
    if (allowListNames({ global, common, cluster }) > MOST_NAMES) refuse(`holds more than ${MOST_NAMES} names`);
    return { global, common, cluster };
  });
}

/** The names one rule allows in one cluster: the three scopes joined, as Krane joins them. */
export function allowedFor(
  list: AllowList,
  ruleId: string,
  cluster: string,
): { readonly roles: ReadonlySet<string>; readonly subjects: ReadonlySet<string>; readonly namespaces: ReadonlySet<string> } {
  const inCluster = own(list.cluster, cluster) as Readonly<Record<string, AllowAttrs>> | undefined;
  const scopes = [list.global, own(list.common, ruleId), inCluster && own(inCluster, ruleId)] as readonly (AllowAttrs | undefined)[];
  const joined = (attribute: AllowAttribute): ReadonlySet<string> => new Set(scopes.flatMap((attrs) => attrs?.[attribute] ?? []));
  return { roles: joined('whitelist_role_names'), subjects: joined('whitelist_subject_names'), namespaces: joined('whitelist_namespace_names') };
}
