import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PASSWORD_LOGIN, SETTINGS, writtenSettings } from './session.fixture';
import { loadSettings, parseSettings, passwordLoginOf } from './settings';
import { unmountedFile } from './sources/fake-prometheus.fixture';

/** SETTINGS as the chart writes them into settings.json, where Krane's custom rules and allow list are two empty texts. */
const WRITTEN = writtenSettings(SETTINGS);

/** Writes `settings` as a settings.json in a folder of its own and returns its path. */
function settingsFileHolding(settings: object): string {
  const file = unmountedFile('settings.json');
  writeFileSync(file, JSON.stringify(settings));
  return file;
}

/** The settings file with `key` left out. */
const without = (key: string): object => Object.fromEntries(Object.entries(WRITTEN).filter(([k]) => k !== key));

/** What stops the server when settings.json at `file` cannot be read, for `reason`. */
const unreadable = (file: string, reason: string): Error => new Error(`netatlas cannot read its settings (${file}): ${reason}.`);

// The chart writes absolute paths; a relative one, as in a settings file kept beside the repository's tests, is read
// against the settings file's folder, as the registry's are.
it.each<[string, object, object]>([
  ['the paths the chart writes as they are', WRITTEN, SETTINGS],
  [
    'relative paths against the folder of the file',
    { ...WRITTEN, login: { ...PASSWORD_LOGIN, passwordFile: 'login/password' }, addedDir: 'added' },
    { ...SETTINGS, login: { ...PASSWORD_LOGIN, passwordFile: '/etc/netatlas/login/password' }, addedDir: '/etc/netatlas/added' },
  ],
])('parseSettings keeps %s', (_name, written, expected) => {
  expect(parseSettings(JSON.stringify(written), '/etc/netatlas')).toStrictEqual(expected);
});

it('a settings file that is not JSON stops the server with a reason naming the file', () => {
  const file = unmountedFile('settings.json');
  writeFileSync(file, '{');
  expect(() => loadSettings(file)).toThrow(new Error(`netatlas cannot read its settings (${file}): it is not JSON.`));
});

it('parseSettings reads a proxy login as its type, its address and its writers', () => {
  const written = { ...WRITTEN, login: { type: 'proxy', address: 'https://netatlas.test', writers: ['e2e-writer'] } };

  expect(parseSettings(JSON.stringify(written), '/etc/netatlas').login).toStrictEqual({ type: 'proxy', address: 'https://netatlas.test', writers: ['e2e-writer'] });
});

// Each login type has its own fields, so a reason names the field under login that is wrong.
it.each<[string, object, string]>([
  ['a proxy login with no address', { type: 'proxy', writers: [] }, 'login.address is missing or empty'],
  ['a proxy login whose writers are one name, not a list', { type: 'proxy', address: 'https://netatlas.test', writers: 'e2e-writer' }, 'login.writers is not a list of names'],
  ['a login of a type netatlas does not know', { type: 'sso' }, 'login.type is not password or proxy'],
  [
    'a password login with no username',
    { type: 'password', makesPassword: true, passwordSecret: 't-login', passwordFile: '/var/run/netatlas/login/password' },
    'login.username is missing or empty',
  ],
])('%s stops the server with a reason naming the file', (_name, login, reason) => {
  const file = settingsFileHolding({ ...WRITTEN, login });

  expect(() => loadSettings(file)).toThrow(unreadable(file, reason));
});

// The password code reads its fields through passwordLoginOf, so a password path that runs with a proxy login stops
// with a reason instead of reading fields that login does not have.
it('passwordLoginOf gives the password login of settings whose login.type is password', () => {
  expect(passwordLoginOf(SETTINGS)).toStrictEqual({
    type: 'password',
    username: 'admin',
    makesPassword: true,
    passwordSecret: 't-login',
    passwordFile: '/var/run/netatlas/login/password',
  });
});

it('passwordLoginOf throws for settings whose login.type is proxy', () => {
  expect(() => passwordLoginOf({ ...SETTINGS, login: { type: 'proxy', address: 'https://netatlas.test', writers: ['e2e-writer'] } })).toThrow(
    new Error('netatlas reads no password with login.type proxy'),
  );
});

// Both edges of the range are read.
it.each<[number, number]>([
  [10, 10],
  [1440, 1440],
])('parseSettings reads tokenMinutes %i as %i', (written, expected) => {
  expect(parseSettings(JSON.stringify({ ...WRITTEN, tokenMinutes: written }), '/etc/netatlas').tokenMinutes).toBe(expected);
});

// tokenMinutes is how long the token of each cluster added on the page is asked to last (addedClusters.tokenMinutes):
// whole minutes, no fewer than the 10 a TokenRequest takes and no more than the day EKS grants. The chart refuses
// other values, so one here means the file was not written by the chart.
it.each<[string, object]>([
  ['9', { ...WRITTEN, tokenMinutes: 9 }],
  ['1441', { ...WRITTEN, tokenMinutes: 1441 }],
  ['10.5', { ...WRITTEN, tokenMinutes: 10.5 }],
  ['"60", a string', { ...WRITTEN, tokenMinutes: '60' }],
  ['left out', without('tokenMinutes')],
])('tokenMinutes %s stops the server with a reason naming the file', (_name, settings) => {
  const file = settingsFileHolding(settings);

  expect(() => loadSettings(file)).toThrow(unreadable(file, 'tokenMinutes is not a whole number from 10 to 1440'));
});

// netatlas reads the node agent's log in Kubescape's namespace, which the chart names (kubescape-operator.ksNamespace).
// The chart always writes it, so a file without it, or with a name no namespace can have, was not written by the chart.
it.each<[string, object, string]>([
  ['left out', without('kubescapeNamespace'), 'kubescapeNamespace is missing or empty'],
  ['empty', { ...WRITTEN, kubescapeNamespace: '' }, 'kubescapeNamespace is missing or empty'],
  ['Bad_Name, which no namespace can be named', { ...WRITTEN, kubescapeNamespace: 'Bad_Name' }, 'kubescapeNamespace is not a namespace name'],
])('kubescapeNamespace %s stops the server with a reason naming the file', (_name, settings, reason) => {
  const file = settingsFileHolding(settings);

  expect(() => loadSettings(file)).toThrow(unreadable(file, reason));
});

it("parseSettings reads Kubescape's namespace as the chart names it", () => {
  expect(parseSettings(JSON.stringify({ ...WRITTEN, kubescapeNamespace: 'security' }), '/etc/netatlas').kubescapeNamespace).toBe('security');
});

/** The settings file with these texts as krane.customRules and krane.allowList. */
const withKrane = (krane: { customRules?: string; allowList?: string }): object => writtenSettings(SETTINGS, { customRules: '', allowList: '', ...krane });

/** A custom rules file that turns risky-get-secrets off, with a comment that makes it exactly `bytes` bytes long. */
function customRulesOf(bytes: number): string {
  const rules = 'rules:\n  - id: risky-get-secrets\n    disabled: true\n# ';
  return `${rules}${'a'.repeat(bytes - rules.length - 1)}\n`;
}

describe("Krane's custom rules and allow list in the settings", () => {
  // The chart writes both values as text, an empty one when the value is not given, and the server parses them when it
  // reads the file: two empty texts are no custom rule and an allow list that allows nothing.
  it('reads two empty texts as no custom rule and an allow list with nothing in it', () => {
    expect(parseSettings(JSON.stringify(WRITTEN), '/etc/netatlas').krane).toStrictEqual({ customRules: null, allowList: { global: {}, common: {}, cluster: {} } });
  });

  it('reads custom rules of exactly 65536 bytes as the rules they hold', () => {
    const text = customRulesOf(65_536);

    expect([Buffer.byteLength(text), parseSettings(JSON.stringify(withKrane({ customRules: text })), '/etc/netatlas').krane.customRules]).toStrictEqual([
      65_536,
      { rules: [{ id: 'risky-get-secrets', disabled: true }], macros: {} },
    ]);
  });

  it("reads an allow list in the form of Krane's whitelist.yaml as its three scopes", () => {
    const allowList = 'rules:\n  global:\n    whitelist_role_names: [g]\n  cluster:\n    atlas-b:\n      risky-get-secrets:\n        whitelist_subject_names: [deployer]\n';

    expect(parseSettings(JSON.stringify(withKrane({ allowList })), '/etc/netatlas').krane.allowList).toStrictEqual({
      global: { whitelist_role_names: ['g'] },
      common: {},
      cluster: { 'atlas-b': { 'risky-get-secrets': { whitelist_subject_names: ['deployer'] } } },
    });
  });

  // A value netatlas cannot read stops the start, as a bad settings file does. A YAML error is told by the parser's code
  // and the place it found it, never by the parser's message, which can quote the text near the error: a subject's name.
  it.each<[string, object, string]>([
    ['custom rules that are not YAML', withKrane({ customRules: 'rules:\n  - id: alice-secret-name\n    info: [' }), 'krane.customRules is not YAML: BAD_INDENT at line 3, column 12'],
    [
      'an allow list that is not YAML',
      withKrane({ allowList: 'rules:\n  global:\n    whitelist_subject_names: [alice-secret-name' }),
      'krane.allowList is not YAML: BAD_INDENT at line 3, column 48',
    ],
    // The YAML parser refuses a hundred aliases or more by throwing, with no code and no place, rather than listing an
    // error: the reason says so, and never uses the thrown error's message.
    [
      'custom rules with 101 aliases of one anchor',
      withKrane({ customRules: `rules:\n  - &r {id: risky-get-secrets, disabled: true}\n${'  - *r\n'.repeat(101)}` }),
      'krane.customRules is not YAML: the parser stopped with no error code, which it does for too many aliases',
    ],
    [
      'an allow list with 101 aliases of one anchor',
      withKrane({ allowList: `rules:\n  global:\n    whitelist_role_names: [&r g${', *r'.repeat(101)}]\n` }),
      'krane.allowList is not YAML: the parser stopped with no error code, which it does for too many aliases',
    ],
    ['custom rules of 65537 bytes', withKrane({ customRules: customRulesOf(65_537) }), 'krane.customRules is longer than 65536 bytes'],
    [
      'custom rules that hold 1001 rules',
      withKrane({ customRules: `rules:\n${'  - {id: risky-get-secrets, disabled: true}\n'.repeat(1001)}` }),
      'krane.customRules holds more than 1000 rules',
    ],
    [
      'a custom rule of a new id with no group_title',
      withKrane({ customRules: 'rules:\n  - id: no-title\n    severity: info\n    info: x\n    template: rbac-managing-subjects\n' }),
      'krane.customRules rule no-title has no group_title',
    ],
    // Krane's rule has the key `disabled`: a mistyped one must not leave the rule on without a word.
    [
      'a custom rule with a key a rule does not have',
      withKrane({ customRules: 'rules:\n  - id: risky-get-secrets\n    disable: true\n' }),
      'krane.customRules rule risky-get-secrets has the key disable, which a rule does not have',
    ],
    // A param is one name or a list of names: anything with more depth than that is not a list of names to compare.
    [
      'a custom rule whose param is a map',
      withKrane({ customRules: 'rules:\n  - id: unauthenticated-subject-access\n    custom_params:\n      baseline_role_names: {name: view}\n' }),
      'krane.customRules rule unauthenticated-subject-access: custom_params.baseline_role_names must be a name or a list of names',
    ],
    [
      'a custom rule whose param is a list that holds a list',
      withKrane({ customRules: 'rules:\n  - id: unauthenticated-subject-access\n    custom_params:\n      baseline_role_names: [[view]]\n' }),
      'krane.customRules rule unauthenticated-subject-access: custom_params.baseline_role_names must be a name or a list of names',
    ],
    [
      'a custom rule whose param is empty',
      withKrane({ customRules: 'rules:\n  - id: unauthenticated-subject-access\n    custom_params:\n      baseline_role_names:\n' }),
      'krane.customRules rule unauthenticated-subject-access: custom_params.baseline_role_names must be a name or a list of names',
    ],
    [
      'a custom rule of a template that counts, with no threshold',
      withKrane({ customRules: 'rules:\n  - id: many-roles\n    group_title: Subjects with many roles\n    severity: info\n    info: x\n    template: multiple-role-subjects\n' }),
      'krane.customRules rule many-roles uses the template multiple-role-subjects and has no threshold',
    ],
    [
      'an allow list naming an attribute no rule reads',
      withKrane({ allowList: 'rules:\n  global:\n    whitelist_user_names: [x]\n' }),
      'krane.allowList rules.global names whitelist_user_names, which no rule reads: whitelist_role_names, whitelist_subject_names or whitelist_namespace_names',
    ],
    [
      'an allow list whose names are one name, not a list',
      withKrane({ allowList: 'rules:\n  common:\n    risky-get-secrets:\n      whitelist_role_names: one\n' }),
      'krane.allowList rules.common.risky-get-secrets.whitelist_role_names must be a list of names',
    ],
    ['an allow list that is a YAML list', withKrane({ allowList: '- a\n' }), "krane.allowList must be a map with rules, as Krane's whitelist.yaml is"],
    [
      'an allow list of 10001 names',
      // Names of a letter and a number in base 36 keep the text under the 65536 bytes a value may have.
      withKrane({ allowList: `rules:\n  global:\n    whitelist_subject_names: [${Array.from({ length: 10_001 }, (_, i) => `n${i.toString(36)}`).join(', ')}]\n` }),
      'krane.allowList holds more than 10000 names',
    ],
    ['a settings file without krane', without('krane'), 'krane is not an object with customRules and allowList'],
  ])('%s stops the server with a reason naming the file', (_name, settings, reason) => {
    const file = settingsFileHolding(settings);

    expect(() => loadSettings(file)).toThrow(unreadable(file, reason));
  });
});
