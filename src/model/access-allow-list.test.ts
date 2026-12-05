import { describe, expect, it } from 'vitest';
import { type AllowList, allowedFor, NO_ALLOW_LIST, parseAllowList } from './access-allow-list';

// Krane's whitelist.yaml allows names in three scopes: global, for every rule; common, per rule id; and cluster, per
// cluster name and then rule id. The names a rule allows in a cluster are the three scopes' lists joined.

/** One role name in each scope, the cluster scope for atlas-b alone, all three for risky-get-secrets. */
const THREE_SCOPES = `rules:
  global:
    whitelist_role_names: [g]
  common:
    risky-get-secrets:
      whitelist_role_names: [c]
  cluster:
    atlas-b:
      risky-get-secrets:
        whitelist_role_names: [k]
`;

/** The allow list parseAllowList gives, or the row stops with the error it gave. */
function allowListOf(text: string): AllowList {
  const list = parseAllowList(text);
  if ('error' in list) throw new Error(`parseAllowList refused the text: ${list.error}`);
  return list;
}

const NOTHING = { roles: new Set<string>(), subjects: new Set<string>(), namespaces: new Set<string>() };

describe("an allow list in Krane's format", () => {
  it('is read as its three scopes, each attribute a list of names', () => {
    expect(allowListOf(THREE_SCOPES)).toStrictEqual({
      global: { whitelist_role_names: ['g'] },
      common: { 'risky-get-secrets': { whitelist_role_names: ['c'] } },
      cluster: { 'atlas-b': { 'risky-get-secrets': { whitelist_role_names: ['k'] } } },
    });
  });

  it.each<[string, string, string, readonly string[]]>([
    ['the global, the rule and the cluster scope joined, for the rule in the cluster the list names', 'risky-get-secrets', 'atlas-b', ['c', 'g', 'k']],
    ['the global and the rule scope, for the rule in another cluster', 'risky-get-secrets', 'atlas-a', ['c', 'g']],
    ['the global scope alone, for another rule', 'risky-list-secrets', 'atlas-b', ['g']],
  ])('allows %s', (_name, rule, cluster, roles) => {
    expect(allowedFor(allowListOf(THREE_SCOPES), rule, cluster)).toStrictEqual({ ...NOTHING, roles: new Set(roles) });
  });

  // Each of the three attributes is joined on its own: a subject's name never allows a role of the same name.
  it('allows role, subject and namespace names apart, and a name two scopes give once', () => {
    const list = allowListOf(`rules:
  global:
    whitelist_subject_names: [deployer]
    whitelist_namespace_names: [legacy]
  common:
    subjects-with-many-roles:
      whitelist_subject_names: [deployer, auditor]
  cluster:
    atlas-b:
      subjects-with-many-roles:
        whitelist_namespace_names: [shop]
`);

    expect(allowedFor(list, 'subjects-with-many-roles', 'atlas-b')).toStrictEqual({
      roles: new Set(),
      subjects: new Set(['auditor', 'deployer']),
      namespaces: new Set(['legacy', 'shop']),
    });
  });

  it('allows nothing when the list is empty', () => {
    expect(allowedFor(NO_ALLOW_LIST, 'risky-get-secrets', 'atlas-b')).toStrictEqual(NOTHING);
  });
});
