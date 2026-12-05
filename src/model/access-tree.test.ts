import { describe, expect, it } from 'vitest';
import { NO_ALLOW_LIST } from './access-allow-list';
import { type AccessResult, evaluateAccess } from './access-evaluate';
import { type TreeLeaf, type TreeNamespace, treeOf, type TreeView } from './access-tree';
import { ACCESS_EXAMPLE } from './fixtures/access';
import { clusterRole, clusterRoleBinding, group, nonResourceRule, rbacOf, role, roleBinding, sa, user } from './fixtures/rbac';
import type { AccessRuleSet } from './krane-rules';
import type { BindingInfo, RbacRule, RoleInfo } from './types';

// The tree of who may do what, as Krane draws it: each namespace, each subject granted something there, each role that
// grants it, then what the role grants, a line per resource or URL. A line chosen is read back as one sentence. The
// tree reads the grants alone, so no rule is needed: platform roles stay in it, as they do in Krane's tree.

const NO_RULES: AccessRuleSet = { rules: [], allow: NO_ALLOW_LIST };
const resultOf = (...objects: readonly (RoleInfo | BindingInfo)[]): AccessResult => evaluateAccess(rbacOf(...objects), NO_RULES, 'atlas-b');

/** The tree as a person reads it: each namespace, its subjects (kind and name), their roles, and the lines of each role. */
const shapeOf = (v: TreeView) =>
  v.namespaces.map((n: TreeNamespace) => [n.namespace, n.subjects.map((s) => [s.kind, s.name, s.roles.map((r) => [r.role, r.leaves.map((l: TreeLeaf) => l.text)])]), n.cut]);

/** The line `text` of the subject named `subject`, in the namespace `namespace`. */
const leafOf = (v: TreeView, namespace: string, subject: string, text: string): TreeLeaf | undefined =>
  v.namespaces
    .find((n) => n.namespace === namespace)
    ?.subjects.find((s) => s.name === subject)
    ?.roles.flatMap((r) => r.leaves)
    .find((l) => l.text === text);

const linesIn = (n: TreeNamespace): number => n.subjects.flatMap((s) => s.roles.flatMap((r) => r.leaves)).length;

/** The first and the last line a namespace shows, by their text. */
const endsOf = (n: TreeNamespace | undefined): readonly (string | undefined)[] => {
  const leaves = n?.subjects.flatMap((s) => s.roles.flatMap((r) => r.leaves)) ?? [];
  return [leaves[0]?.text, leaves.at(-1)?.text];
};

describe('the tree', () => {
  // A RoleBinding grants in its own namespace, also when it names a ClusterRole that Kubernetes made.
  it('reads a line back as what the namespace lets a subject do, through which role', () => {
    const bootstrapper = clusterRole('system:node-bootstrapper', [[['certificates.k8s.io'], ['certificatesigningrequests'], ['create', 'get', 'list', 'watch']]], { platform: true });
    const view = treeOf(resultOf(bootstrapper, roleBinding('kube-system', 'bootstrappers', bootstrapper, [group('system:bootstrappers')])), 'atlas-b', null);

    expect([shapeOf(view), view.chosen?.readback, view.cut, view.empty]).toStrictEqual([
      [['kube-system', [['Group', 'system:bootstrappers', [['ClusterRole system:node-bootstrapper', ['create, get, list, watch certificatesigningrequests (certificates.k8s.io)']]]]], null]],
      'Namespace kube-system lets Group system:bootstrappers create, get, list, watch certificatesigningrequests (certificates.k8s.io), through ClusterRole system:node-bootstrapper.',
      null,
      null,
    ]);
  });

  // A rule of URLs names no API group, so its line has none.
  it('lists cluster-admin bound to system:masters under every namespace, with its rule of resources and its rule of URLs', () => {
    const admin = clusterRole('cluster-admin', [[['*'], ['*'], ['*']], nonResourceRule(['*'], ['*'])], { platform: true });
    const view = treeOf(resultOf(admin, clusterRoleBinding('cluster-admin', admin, [group('system:masters')])), 'atlas-b', null);

    expect([shapeOf(view), view.chosen?.readback]).toStrictEqual([
      [['every namespace', [['Group', 'system:masters', [['ClusterRole cluster-admin', ['* * (*)', '* *']]]]], null]],
      'Every namespace lets Group system:masters * * (*), through ClusterRole cluster-admin.',
    ]);
  });

  // A request for a URL that is not a resource has no namespace, so Kubernetes reads only ClusterRoleBindings for it: a
  // RoleBinding to a role with a rule of URLs grants the role's resources in its namespace and no URL.
  it("gives a RoleBinding's lines of a role without its URLs, and a ClusterRoleBinding's with them", () => {
    const admin = clusterRole('cluster-admin', [[['*'], ['*'], ['*']], nonResourceRule(['*'], ['*'])]);
    const view = treeOf(resultOf(admin, roleBinding('team', 'bob-admin', admin, [user('bob')]), clusterRoleBinding('carol-admin', admin, [user('carol')])), 'atlas-b', null);

    expect(shapeOf(view)).toStrictEqual([
      ['every namespace', [['User', 'carol', [['ClusterRole cluster-admin', ['* * (*)', '* *']]]]], null],
      ['team', [['User', 'bob', [['ClusterRole cluster-admin', ['* * (*)']]]]], null],
    ]);
  });

  it('reads back no URL for a subject a RoleBinding names', () => {
    const admin = clusterRole('cluster-admin', [[['*'], ['*'], ['*']], nonResourceRule(['*'], ['*'])]);
    const view = treeOf(resultOf(admin, roleBinding('team', 'bob-admin', admin, [user('bob')])), 'atlas-b', null);

    expect([shapeOf(view), view.chosen?.readback]).toStrictEqual([
      [['team', [['User', 'bob', [['ClusterRole cluster-admin', ['* * (*)']]]]], null]],
      'Namespace team lets User bob * * (*), through ClusterRole cluster-admin.',
    ]);
  });

  describe('a subject granted a named secret in shop and a URL everywhere', () => {
    const reader = role('shop', 'reader', [[[''], ['secrets'], ['get'], ['db-password']]]);
    const health = clusterRole('health', [nonResourceRule(['/healthz'], ['get'])]);
    const result = resultOf(reader, roleBinding('shop', 'reader', reader, [user('alice')]), health, clusterRoleBinding('health', health, [user('alice')]));

    it('names the core group and the resource names a rule narrows to, and gives a URL with its verb', () => {
      expect(shapeOf(treeOf(result, 'atlas-b', null))).toStrictEqual([
        ['every namespace', [['User', 'alice', [['ClusterRole health', ['get /healthz']]]]], null],
        ['shop', [['User', 'alice', [['Role shop / reader', ['get secrets (core) named db-password']]]]], null],
      ]);
    });

    it.each<[string, string, string]>([
      ['shop', 'get secrets (core) named db-password', 'Namespace shop lets User alice get secrets (core) named db-password, through Role shop / reader.'],
      ['every namespace', 'get /healthz', 'Every namespace lets User alice get /healthz, through ClusterRole health.'],
    ])('reads back the line chosen in %s: %s', (namespace, text, readback) => {
      const key = leafOf(treeOf(result, 'atlas-b', null), namespace, 'alice', text)?.key ?? 'no such line';

      expect(treeOf(result, 'atlas-b', key).chosen?.readback).toBe(readback);
    });
  });

  it('gives a rule of two resources a line for each', () => {
    const deployer = role('shop', 'deployer', [[['apps'], ['deployments', 'statefulsets'], ['create', 'patch']]]);
    const view = treeOf(resultOf(deployer, roleBinding('shop', 'deployer', deployer, [sa('shop', 'deployer')])), 'atlas-b', null);

    expect(shapeOf(view)).toStrictEqual([['shop', [['ServiceAccount', 'shop / deployer', [['Role shop / deployer', ['create, patch deployments (apps)', 'create, patch statefulsets (apps)']]]]], null]]);
  });

  // Every namespace first, then the namespaces by name; in each, the subjects by kind then name, their roles by text.
  it('orders the namespaces, the subjects and the roles', () => {
    const viewer = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
    const writer = role('shop', 'writer', [[[''], ['pods'], ['create']]]);
    const view = treeOf(
      resultOf(
        viewer,
        writer,
        roleBinding('shop', 'writer', writer, [user('bob')]),
        roleBinding('shop', 'viewers', viewer, [user('bob'), sa('shop', 'a'), group('z')]),
        roleBinding('billing', 'viewers', viewer, [group('g1')]),
        clusterRoleBinding('viewers', viewer, [user('zed')]),
      ),
      'atlas-b',
      null,
    );

    expect(shapeOf(view)).toStrictEqual([
      ['every namespace', [['User', 'zed', [['ClusterRole viewer', ['get pods (core)']]]]], null],
      ['billing', [['Group', 'g1', [['ClusterRole viewer', ['get pods (core)']]]]], null],
      [
        'shop',
        [
          ['Group', 'z', [['ClusterRole viewer', ['get pods (core)']]]],
          ['ServiceAccount', 'shop / a', [['ClusterRole viewer', ['get pods (core)']]]],
          [
            'User',
            'bob',
            [
              ['ClusterRole viewer', ['get pods (core)']],
              ['Role shop / writer', ['create pods (core)']],
            ],
          ],
        ],
        null,
      ],
    ]);
  });
});

describe('the line chosen', () => {
  const pods = role('shop', 'pods', [[[''], ['pods'], ['get']], [[''], ['pods/log'], ['list']]]);
  const result = resultOf(pods, roleBinding('shop', 'pods', pods, [sa('shop', 'deployer')]));

  it('is the first line while none is chosen', () => {
    expect(treeOf(result, 'atlas-b', null).chosen?.text).toBe('get pods (core)');
  });

  it('is the first line when the address names a line the tree does not hold', () => {
    expect(treeOf(result, 'atlas-b', 'no-such-line').chosen?.text).toBe('get pods (core)');
  });

  it('is the line the address names', () => {
    const key = leafOf(treeOf(result, 'atlas-b', null), 'shop', 'shop / deployer', 'list pods/log (core)')?.key ?? 'no such line';

    expect(treeOf(result, 'atlas-b', key).chosen?.text).toBe('list pods/log (core)');
  });

  // Three subjects hold the same line of one role: choosing one reads back that subject, never another of the three.
  it.each<[string, string]>([
    ['access-example:auditors', 'Namespace access-example lets Group access-example:auditors get secrets (core), through Role access-example / secret-reader.'],
    ['<b>access-example-user</b>', 'Namespace access-example lets User <b>access-example-user</b> get secrets (core), through Role access-example / secret-reader.'],
  ])("is the example's line of %s, read back with the name as written", (subject, readback) => {
    const example = evaluateAccess(ACCESS_EXAMPLE.rbac, NO_RULES, 'atlas-b');
    const key = leafOf(treeOf(example, 'atlas-b', null), 'access-example', subject, 'get secrets (core)')?.key ?? 'no such line';

    expect(treeOf(example, 'atlas-b', key).chosen?.readback).toBe(readback);
  });
});

describe('a tree with no line', () => {
  // A binding to a role that does not exist grants nothing, so it has no line.
  it.each<[string, AccessResult]>([
    ['no binding at all', resultOf()],
    ['a binding to a role that does not exist', resultOf(roleBinding('shop', 'missing', { kind: 'Role', name: 'no-such-role' }, [sa('shop', 'deployer')]))],
  ])('says no binding grants a role that exists, with %s', (_case, result) => {
    const view = treeOf(result, 'atlas-b', null);

    expect([view.namespaces, view.chosen, view.cut, view.empty]).toStrictEqual([[], null, null, 'No binding in atlas-b grants a role that exists.']);
  });
});

describe('the bounds of the tree', () => {
  /** A Role of `namespace` with one rule of `count` resources, bound to one user: `count` lines. */
  const linesOfOne = (namespace: string, count: number): readonly (RoleInfo | BindingInfo)[] => {
    const many = role(namespace, 'many', [[[''], Array.from({ length: count }, (_, i) => `resource-${String(i).padStart(4, '0')}`), ['get']]]);
    return [many, roleBinding(namespace, 'many', many, [user('reader')])];
  };

  // The lines kept are the first in the role's order: the last one is left out.
  it('shows the first 1,000 lines of a namespace and says how many it holds', () => {
    const view = treeOf(resultOf(...linesOfOne('shop', 1001)), 'atlas-b', null);

    expect([view.namespaces.map((n) => [n.namespace, linesIn(n), ...endsOf(n), n.cut]), view.cut]).toStrictEqual([
      [['shop', 1000, 'get resource-0000 (core)', 'get resource-0999 (core)', 'netatlas shows 1,000 of the 1,001 lines of shop.']],
      null,
    ]);
  });

  // The namespaces kept are the first by name: ns-6, the last, is left out whole.
  it('shows the first 5,000 lines in all and says how many the cluster holds', () => {
    const view = treeOf(resultOf(...['ns-1', 'ns-2', 'ns-3', 'ns-4', 'ns-5'].flatMap((ns) => linesOfOne(ns, 1000)), ...linesOfOne('ns-6', 1)), 'atlas-b', null);

    // No namespace holds more than 1,000 lines, so none says it was cut.
    expect([view.namespaces.map((n) => [n.namespace, linesIn(n), n.cut]), view.cut]).toStrictEqual([
      [
        ['ns-1', 1000, null],
        ['ns-2', 1000, null],
        ['ns-3', 1000, null],
        ['ns-4', 1000, null],
        ['ns-5', 1000, null],
      ],
      'netatlas shows the first 5,000 of 5,001 lines. Choose fewer namespaces to see the others.',
    ]);
  });

  // The bound in all can leave a namespace fewer lines than its own bound: its sentence states the number it shows.
  it.each<[string, number, string, string]>([
    ['more lines than its own bound', 1500, 'netatlas shows 100 of the 1,500 lines of f.', 'netatlas shows the first 5,000 of 6,400 lines. Choose fewer namespaces to see the others.'],
    ['fewer lines than its own bound', 600, 'netatlas shows 100 of the 600 lines of f.', 'netatlas shows the first 5,000 of 5,500 lines. Choose fewer namespaces to see the others.'],
  ])('says how many lines it shows of a namespace the bound in all cuts, of %s', (_case, last, sentence, inAll) => {
    const view = treeOf(resultOf(...['a', 'b', 'c', 'd'].flatMap((ns) => linesOfOne(ns, 1000)), ...linesOfOne('e', 900), ...linesOfOne('f', last)), 'atlas-b', null);

    expect([view.namespaces.map((n) => [n.namespace, linesIn(n), n.cut]), endsOf(view.namespaces.at(-1)), view.cut]).toStrictEqual([
      [
        ['a', 1000, null],
        ['b', 1000, null],
        ['c', 1000, null],
        ['d', 1000, null],
        ['e', 900, null],
        ['f', 100, sentence],
      ],
      ['get resource-0000 (core)', 'get resource-0099 (core)'],
      inAll,
    ]);
  });
});

// A rule may narrow to a thousand names of 253 characters each: a line, its read-back and its key in the page's address
// carry five of them at most, so that one rule cannot make a page of hundreds of megabytes.
describe('the names a line narrows to', () => {
  /** A Role of shop whose one rule gets secrets of `count` names, secret-000 and on, bound to alice. */
  const narrowed = (count: number): AccessResult => {
    const reader = role('shop', 'reader', [[[''], ['secrets'], ['get'], Array.from({ length: count }, (_, i) => `secret-${String(i).padStart(3, '0')}`)]]);
    return resultOf(reader, roleBinding('shop', 'reader', reader, [user('alice')]));
  };

  it.each<[number, string]>([
    [5, 'get secrets (core) named secret-000, secret-001, secret-002, secret-003, secret-004'],
    [6, 'get secrets (core) named secret-000, secret-001, secret-002, secret-003, secret-004 and 1 more'],
    [1000, 'get secrets (core) named secret-000, secret-001, secret-002, secret-003, secret-004 and 995 more'],
  ])('of %i names shows the first five as written', (count, text) => {
    expect(treeOf(narrowed(count), 'atlas-b', null).chosen?.text).toBe(text);
  });

  it('reads back the first five names of a rule of 1,000', () => {
    expect(treeOf(narrowed(1000), 'atlas-b', null).chosen?.readback).toBe(
      'Namespace shop lets User alice get secrets (core) named secret-000, secret-001, secret-002, secret-003, secret-004 and 995 more, through Role shop / reader.',
    );
  });

  // The longest names Kubernetes allows: a namespace of 63 characters, an account and a role of 253.
  it("keeps a line's key in the address to 200 characters, and that key still reads back its own line", () => {
    const namespace = 'n'.repeat(63);
    const account = 'a'.repeat(253);
    const name = 'r'.repeat(253);
    const long = role(namespace, name, [[[''], ['pods', 'services'], ['get']]]);
    const result = resultOf(long, roleBinding(namespace, 'long', long, [sa(namespace, account)]));
    const key = leafOf(treeOf(result, 'atlas-b', null), namespace, `${namespace} / ${account}`, 'get services (core)')?.key ?? 'no such line';

    expect([key.length <= 200, treeOf(result, 'atlas-b', key).chosen?.readback]).toStrictEqual([
      true,
      `Namespace ${namespace} lets ServiceAccount ${namespace} / ${account} get services (core), through Role ${namespace} / ${name}.`,
    ]);
  });
});

// The Namespaces filter reaches the lines past the tree's bounds: a person chooses the namespaces to see. A grant in
// every namespace is a grant in each chosen one, so its lines stay, as a row of every namespace stays on Findings.
describe('the tree with the Namespaces filter', () => {
  it("shows every namespace's lines and the chosen namespace's, and no other namespace", () => {
    const view = treeOf(evaluateAccess(ACCESS_EXAMPLE.rbac, NO_RULES, 'atlas-b'), 'atlas-b', null, ['access-example']);
    const shape = shapeOf(view);

    expect([shape.map(([namespace]) => namespace), shape[1]]).toStrictEqual([
      ['every namespace', 'access-example'],
      [
        'access-example',
        [
          ['Group', 'access-example:auditors', [['Role access-example / secret-reader', ['get secrets (core)']]]],
          ['ServiceAccount', 'access-example / wide', [['Role access-example / allowed-secret-reader', ['get secrets (core)']]]],
          ['User', '<b>access-example-user</b>', [['Role access-example / secret-reader', ['get secrets (core)']]]],
          ['User', 'access-example-\uFFFDresu', [['Role access-example / secret-reader', ['get secrets (core)']]]],
        ],
        null,
      ],
    ]);
  });

  /** Lines in every namespace, in billing and in shop. */
  const ACROSS = (() => {
    const viewer = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
    return resultOf(viewer, clusterRoleBinding('viewers', viewer, [user('zed')]), roleBinding('billing', 'viewers', viewer, [group('g1')]), roleBinding('shop', 'viewers', viewer, [user('bob')]));
  })();

  it('offers the namespaces that hold a line, by name, every namespace not among them', () => {
    expect(treeOf(ACROSS, 'atlas-b', null).choices).toStrictEqual(['billing', 'shop']);
  });

  it('offers every namespace that holds a line while one is chosen', () => {
    expect(treeOf(ACROSS, 'atlas-b', null, ['shop']).choices).toStrictEqual(['billing', 'shop']);
  });

  // No grant in every namespace and none in billing: the filter leaves no line, and the tree says where it looked.
  it('says no binding grants a role in the namespaces chosen or in every namespace when none holds a line', () => {
    const viewer = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
    const view = treeOf(resultOf(viewer, roleBinding('shop', 'viewers', viewer, [user('bob')])), 'atlas-b', null, ['billing']);

    expect([view.namespaces, view.empty]).toStrictEqual([[], 'No binding grants a role that exists in the chosen namespaces or in every namespace.']);
  });

  // The bound of a namespace stays with the filter on: choosing shop alone shows no more of shop.
  it('shows 1,000 lines of a namespace chosen and says how many it holds', () => {
    const many = role('shop', 'many', [[[''], Array.from({ length: 1020 }, (_, i) => `resource-${String(i).padStart(4, '0')}`), ['get']]]);
    const viewer = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
    const result = resultOf(many, roleBinding('shop', 'many', many, [user('reader')]), viewer, roleBinding('billing', 'viewer', viewer, [user('reader')]));
    const view = treeOf(result, 'atlas-b', null, ['shop']);

    expect([view.namespaces.map((n) => [n.namespace, linesIn(n), ...endsOf(n), n.cut]), view.cut]).toStrictEqual([
      [['shop', 1000, 'get resource-0000 (core)', 'get resource-0999 (core)', 'netatlas shows 1,000 of the 1,020 lines of shop.']],
      null,
    ]);
  });
});

// A rule may hold a thousand verbs and a thousand API groups of 253 characters each. A line writes them in order while
// the text of them fits in 200 characters, always the first, then how many more: the groups inside the brackets.
describe('the verbs and API groups a line writes', () => {
  /** One line's text: a Role of shop with this one rule, bound to alice. */
  const lineOf = (rule: RbacRule): string | undefined => {
    const r = role('shop', 'one-rule', [rule]);
    return treeOf(resultOf(r, roleBinding('shop', 'one-rule', r, [user('alice')])), 'atlas-b', null).chosen?.text;
  };
  const resources = (apiGroups: readonly string[], verbs: readonly string[], resource = 'pods'): RbacRule => ({ apiGroups, resources: [resource], verbs, resourceNames: [], nonResourceURLs: [] });
  /** `count` texts of `width` characters: a letter repeated, then the entry's number. */
  const many = (count: number, width: number, letter: string): string[] => Array.from({ length: count }, (_, i) => `${letter.repeat(width - 3)}${String(i).padStart(3, '0')}`);
  const LONG_VERBS = many(997, 253, 'v');
  const LONG_GROUPS = many(998, 253, 'g');

  it.each<[string, RbacRule, string]>([
    [
      'eight verbs and seven groups of an ordinary rule, every one',
      resources(['', 'apps', 'batch', 'extensions', 'networking.k8s.io', 'policy', 'rbac.authorization.k8s.io'], ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection']),
      'get, list, watch, create, update, patch, delete, deletecollection pods (core, apps, batch, extensions, networking.k8s.io, policy, rbac.authorization.k8s.io)',
    ],
    ['three short verbs before 997 long ones, the three', resources([''], ['get', 'list', 'watch', ...LONG_VERBS], 'secrets'), 'get, list, watch and 997 more secrets (core)'],
    ['the core group and apps before 998 long groups, the two', resources(['', 'apps', ...LONG_GROUPS], ['get'], 'secrets'), 'get secrets (core, apps and 998 more)'],
    // Sixteen verbs of ten characters make 190 characters; a seventeenth would make 202.
    [
      '60 verbs of ten characters, the first sixteen',
      resources([''], Array.from({ length: 60 }, (_, i) => `verb-${String(i).padStart(5, '0')}`)),
      'verb-00000, verb-00001, verb-00002, verb-00003, verb-00004, verb-00005, verb-00006, verb-00007, verb-00008, verb-00009, verb-00010, verb-00011, verb-00012, verb-00013, verb-00014, verb-00015 and 44 more pods (core)',
    ],
    [
      '60 groups of ten characters, the first sixteen',
      resources(Array.from({ length: 60 }, (_, i) => `group${String(i).padStart(2, '0')}.io`), ['get']),
      'get pods (group00.io, group01.io, group02.io, group03.io, group04.io, group05.io, group06.io, group07.io, group08.io, group09.io, group10.io, group11.io, group12.io, group13.io, group14.io, group15.io and 44 more)',
    ],
    // 197 characters, a comma and a space and b make 200, which fits; c would make 203.
    ['verbs that come to 200 characters exactly, every one of them', resources([''], ['v'.repeat(197), 'b', 'c']), `${'v'.repeat(197)}, b and 1 more pods (core)`],
    ['a first verb longer than 200 characters, whole', resources([''], ['v'.repeat(253), 'get']), `${'v'.repeat(253)} and 1 more pods (core)`],
    ['a first group longer than 200 characters, whole', resources(['g'.repeat(253), 'apps'], ['get']), `get pods (${'g'.repeat(253)} and 1 more)`],
    ['one verb longer than 200 characters and no other, whole', resources([''], ['v'.repeat(253)]), `${'v'.repeat(253)} pods (core)`],
  ])('of %s', (_case, rule, text) => {
    expect(lineOf(rule)).toBe(text);
  });

  // A URL has no group, so its line writes the verbs alone.
  it('of a rule of a URL with 60 verbs of ten characters, the first sixteen', () => {
    const health = clusterRole('health', [nonResourceRule(['/healthz'], Array.from({ length: 60 }, (_, i) => `verb-${String(i).padStart(5, '0')}`))]);

    expect(treeOf(resultOf(health, clusterRoleBinding('health', health, [user('alice')])), 'atlas-b', null).chosen?.text).toBe('verb-00000, verb-00001, verb-00002, verb-00003, verb-00004, verb-00005, verb-00006, verb-00007, verb-00008, verb-00009, verb-00010, verb-00011, verb-00012, verb-00013, verb-00014, verb-00015 and 44 more /healthz');
  });

  it('of a rule of 1,000 verbs, read back with the verbs that fit', () => {
    const r = role('shop', 'reader', [[[''], ['secrets'], ['get', 'list', 'watch', ...LONG_VERBS]]]);

    expect(treeOf(resultOf(r, roleBinding('shop', 'reader', r, [user('alice')])), 'atlas-b', null).chosen?.readback).toBe(
      'Namespace shop lets User alice get, list, watch and 997 more secrets (core), through Role shop / reader.',
    );
  });
});
