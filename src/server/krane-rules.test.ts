import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRuleFile, resolveRules, type RuleFile } from '@/model/krane-rules';
import { kraneRulesFile, loadKraneRules } from './krane-rules';
import { kraneRule, kraneRules } from './krane-rules.fixture';
import { serverSettingsFile } from './session.fixture';

// The rows that read Krane's own file, which netatlas carries under third-party/krane. Vitest runs in the repository's
// root, the folder the server reads the file from in `next dev` too.

afterEach(() => {
  vi.unstubAllEnvs();
});

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** A custom rules file of this text, or the row stops with the error parseRuleFile gave. */
function customOf(text: string): RuleFile {
  const file = parseRuleFile(text);
  if ('error' in file) throw new Error(`parseRuleFile refused the text: ${file.error}`);
  return file;
}

describe("Krane's rule file, as netatlas carries it", () => {
  // The licence asks for the copyright notice to stay and for a changed file to say what changed: netatlas adds a note
  // of five lines and keeps every byte of Krane's file after it, so an update is a new download with a new hash. The
  // note names Krane's repository and its copyright line, which are written in the carried file and the docs' credit
  // only, so the row holds the note's hash: the hash of the five lines the release's plan gives, each ending in a newline.
  it("starts with netatlas's note of five lines, and every byte after it is Krane's file at the commit it names", () => {
    const bytes = readFileSync(join(process.cwd(), 'third-party', 'krane', 'rules.yaml'));
    let end = 0;
    for (let line = 0; line < 5; line++) end = bytes.indexOf(0x0a, end) + 1;
    const note = bytes.subarray(0, end);
    const krane = bytes.subarray(end);

    expect({ note: sha256(note), krane: { bytes: krane.length, sha256: sha256(krane) } }).toStrictEqual({
      note: '286196af1634a0d1a9fdf3ec72c2588519e4ebc11c1eba0de3742d4ff4d2357c',
      krane: { bytes: 27_144, sha256: '6836300ab85aacb5290feed7b6b056285a4b7f24628eb3860505d81b59d1f7d8' },
    });
  });

  it('is read from third-party/krane/rules.yaml under the working folder, where the standalone server finds it too', () => {
    expect(kraneRulesFile()).toBe(join(process.cwd(), 'third-party', 'krane', 'rules.yaml'));
  });

  it('a file that is not there stops the start with a sentence naming it', () => {
    expect(() => loadKraneRules('/no/such/file.yaml')).toThrow(new Error("netatlas cannot read Krane's rules (/no/such/file.yaml): there is no such file."));
  });
});

describe("Krane's rules, resolved with no custom rule", () => {
  it('are 53, from example-rule to risky-add-rolebinding, in the order of the file', () => {
    const rules = kraneRules();

    expect([rules.length, rules.slice(0, 3).map((r) => r.id), rules.at(-1)?.id]).toStrictEqual([
      53,
      ['example-rule', 'unauthenticated-subject-access', 'subjects-with-privileged-psp-not-scoped-to-ns'],
      'risky-add-rolebinding',
    ]);
  });

  // 44 rules are data a role is matched against, 6 are named templates netatlas codes, one is Krane's graph query that
  // netatlas codes, and two it does not evaluate: the example, which is a query, and the PodSecurityPolicy template.
  it('are read by how netatlas evaluates each', () => {
    const counts: Record<string, number> = {};
    for (const rule of kraneRules()) counts[rule.how.kind] = (counts[rule.how.kind] ?? 0) + 1;
    const notEvaluated = kraneRules().flatMap((r) => (r.how.kind === 'not-evaluated' ? [[r.id, r.how.reason]] : []));

    expect([counts, notEvaluated]).toStrictEqual([
      { 'risky-role': 44, template: 6, unauthenticated: 1, 'not-evaluated': 2 },
      [
        ['example-rule', 'query'],
        ['subjects-with-privileged-psp-not-scoped-to-ns', 'psp'],
      ],
    ]);
  });

  // The Rules tab says who turned a rule off: here Krane's file, which turns off its example.
  it("turn off example-rule alone, by Krane's file, and come from Krane every one", () => {
    const rules = kraneRules();

    expect([rules.filter((r) => !r.on).map((r) => [r.id, r.offBy]), [...new Set(rules.map((r) => r.from))]]).toStrictEqual([[['example-rule', 'krane']], ['krane']]);
  });

  it('read risky-exec-pods as two match rules a role must both grant, of the core group', () => {
    const rule = kraneRule('risky-exec-pods');

    expect([rule.how, rule.severity]).toStrictEqual([
      {
        kind: 'risky-role',
        matchRules: [
          { apiGroups: [''], resources: ['pods/exec'], verbs: ['create'], nonResourceURLs: [] },
          { apiGroups: [''], resources: ['pods'], verbs: ['get'], nonResourceURLs: [] },
        ],
      },
      'danger',
    ]);
  });

  // The two rules that count compare with their threshold, so it is part of how netatlas evaluates them.
  it.each<[string, string, number]>([
    ['subjects-with-many-roles', 'multiple-role-subjects', 4],
    ['namespaces-with-many-subjects', 'multiple-subject-namespaces', 5],
  ])('read %s as the template %s with the threshold %i', (id, template, threshold) => {
    expect(kraneRule(id).how).toStrictEqual({ kind: 'template', template, threshold });
  });

  it("read the names of unauthenticated-subject-access's query as its params", () => {
    expect(kraneRule('unauthenticated-subject-access').params).toStrictEqual({
      unauthenticated_subject_names: ['system:anonymous', 'system:unauthenticated'],
      baseline_role_names: ['system:public-info-viewer', 'kubeadm:bootstrap-signer-clusterinfo'],
    });
  });

  it("read risky-get-secrets's info on one line, as Krane's report writes it", () => {
    expect(kraneRule('risky-get-secrets').info).toBe('Roles/ClusterRoles allowing to view specific secrets. This can be dangerous. Review listed Roles!');
  });

  // netatlas codes Krane's one graph query that it evaluates, so it does so only while the query is the one it coded:
  // a query changed by a single character is a query netatlas has not read, and is listed as not evaluated.
  it('read unauthenticated-subject-access as a query netatlas does not evaluate once its query differs by one character', () => {
    const base = loadKraneRules();
    const query = String(base.rules.find((r) => r.id === 'unauthenticated-subject-access')?.query);
    const changedQuery = query.replace('MATCH', 'MATCh');
    const changed: RuleFile = { ...base, rules: base.rules.map((r) => (r.id === 'unauthenticated-subject-access' ? { ...r, query: changedQuery } : r)) };
    const result = resolveRules(changed, null);
    if ('error' in result) throw new Error(result.error);
    const charactersChanged = [...query].filter((c, i) => c !== changedQuery[i]).length;

    expect([charactersChanged, changedQuery.length - query.length, kraneRule('unauthenticated-subject-access', result).how]).toStrictEqual([
      1,
      0,
      { kind: 'not-evaluated', reason: 'query' },
    ]);
  });
});

// Krane merges its custom rules file into its rules by id: a rule of an id Krane has changes that rule's fields one by
// one, and a new id is appended in the custom file's order.
describe("Krane's rules with this install's custom rules", () => {
  it('turn off the rule a custom rule disables, and leave every other field and every other rule as Krane writes them', () => {
    const custom = customOf('rules:\n  - id: risky-get-secrets\n    disabled: true\n');

    expect(kraneRules(custom)).toStrictEqual(kraneRules().map((r) => (r.id === 'risky-get-secrets' ? { ...r, on: false, offBy: 'custom', from: 'krane-changed' } : r)));
  });

  // A custom rule that changes the example's info leaves it off by Krane's file, which still turns it off.
  it("leave example-rule off by Krane's file when a custom rule changes only its info", () => {
    const rule = kraneRule('example-rule', kraneRules(customOf('rules:\n  - id: example-rule\n    info: Our own words.\n')));

    expect([rule.on, rule.offBy, rule.from, rule.info]).toStrictEqual([false, 'krane', 'krane-changed', 'Our own words.']);
  });

  it('take the threshold a custom rule gives', () => {
    const rule = kraneRule('subjects-with-many-roles', kraneRules(customOf('rules:\n  - id: subjects-with-many-roles\n    threshold: 6\n')));

    expect([rule.how, rule.from]).toStrictEqual([{ kind: 'template', template: 'multiple-role-subjects', threshold: 6 }, 'krane-changed']);
  });

  it('append a custom rule of a new id as the 54th, matched against roles when it uses the template risky-role', () => {
    const rules = kraneRules(
      customOf(`rules:
  - id: configmap-readers
    group_title: Roles that read ConfigMaps
    severity: info
    info: Review them.
    template: risky-role
    match_rules:
      - apiGroups: ['']
        resources: [configmaps]
        verbs: [get]
`),
    );

    expect([rules.length, rules.at(-1)]).toStrictEqual([
      54,
      {
        id: 'configmap-readers',
        title: 'Roles that read ConfigMaps',
        severity: 'info',
        info: 'Review them.',
        on: true,
        offBy: null,
        how: { kind: 'risky-role', matchRules: [{ apiGroups: [''], resources: ['configmaps'], verbs: ['get'], nonResourceURLs: [] }] },
        params: {},
        from: 'custom',
      },
    ]);
  });

  // netatlas evaluates no query a team writes: the rule is kept, and the Rules tab lists it as not evaluated.
  it('keep a custom rule written as a query, as a rule netatlas does not evaluate', () => {
    const rules = kraneRules(
      customOf(`rules:
  - id: team-graph-check
    group_title: Subjects a team's query names
    severity: ':warning'
    info: An example.
    query: 'MATCH (s:Subject) RETURN s.name'
    writer: 'result.name'
`),
    );

    expect(rules.at(-1)).toStrictEqual({
      id: 'team-graph-check',
      title: "Subjects a team's query names",
      severity: 'warning',
      info: 'An example.',
      on: true,
      offBy: null,
      how: { kind: 'not-evaluated', reason: 'query' },
      params: {},
      from: 'custom',
    });
  });

  // A custom rule's params merge key by key, so a team can empty one list of the query's names and keep the other.
  it("merge the params of unauthenticated-subject-access key by key, and still evaluate it, whose query stays Krane's", () => {
    const rule = kraneRule('unauthenticated-subject-access', kraneRules(customOf('rules:\n  - id: unauthenticated-subject-access\n    custom_params:\n      baseline_role_names: []\n')));

    expect([rule.how, rule.params]).toStrictEqual([
      { kind: 'unauthenticated' },
      { unauthenticated_subject_names: ['system:anonymous', 'system:unauthenticated'], baseline_role_names: [] },
    ]);
  });

  // A team may write a param of one value without brackets: it is read as a list of that one value, as text, the form
  // every param takes.
  it.each<[string, string, Readonly<Record<string, readonly string[]>>]>([
    ['one name as a list of that name', 'team: platform', { team: ['platform'] }],
    ['one number as a list of that number written as text', 'limit: 3', { limit: ['3'] }],
    ['a list of names as that list', 'teams: [platform, payments]', { teams: ['platform', 'payments'] }],
    ['true as a list of the text true', 'flag: true', { flag: ['true'] }],
  ])('keep a param of a custom rule written as a query that is %s, the rule listed as not evaluated', (_name, param, params) => {
    const rule = kraneRule(
      'team-graph-check',
      kraneRules(
        customOf(`rules:
  - id: team-graph-check
    group_title: Subjects a team's query names
    severity: info
    info: An example.
    query: 'MATCH (s:Subject) RETURN s.name'
    writer: 'result.name'
    custom_params:
      ${param}
`),
      ),
    );

    expect([rule.how, rule.params]).toStrictEqual([{ kind: 'not-evaluated', reason: 'query' }, params]);
  });
});

describe("the rules a page reads, read once", () => {
  it('are the same object at every read', async () => {
    vi.resetModules();
    serverSettingsFile();
    const { accessRules } = await import('./krane-rules');

    expect(accessRules()).toBe(accessRules());
  });

  it("are Krane's merged with the settings' custom rules, with the settings' allow list", async () => {
    vi.resetModules();
    serverSettingsFile(
      {},
      {
        customRules: 'rules:\n  - id: risky-get-secrets\n    disabled: true\n',
        allowList: 'rules:\n  common:\n    risky-get-secrets:\n      whitelist_role_names: [allowed-secret-reader]\n',
      },
    );
    const { accessRules } = await import('./krane-rules');
    const set = accessRules();

    expect([set.rules.length, kraneRule('risky-get-secrets', set.rules).on, set.allow]).toStrictEqual([
      53,
      false,
      { global: {}, common: { 'risky-get-secrets': { whitelist_role_names: ['allowed-secret-reader'] } }, cluster: {} },
    ]);
  });
});
