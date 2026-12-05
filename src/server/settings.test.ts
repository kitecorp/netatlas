import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PASSWORD_LOGIN, SETTINGS } from './session.fixture';
import { loadSettings, parseSettings, passwordLoginOf } from './settings';
import { unmountedFile } from './sources/fake-prometheus.fixture';

/** Writes `settings` as a settings.json in a folder of its own and returns its path. */
function settingsFileHolding(settings: object): string {
  const file = unmountedFile('settings.json');
  writeFileSync(file, JSON.stringify(settings));
  return file;
}

/** SETTINGS with `key` left out of the file. */
const without = (key: string): object => Object.fromEntries(Object.entries(SETTINGS).filter(([k]) => k !== key));

/** What stops the server when settings.json at `file` cannot be read, for `reason`. */
const unreadable = (file: string, reason: string): Error => new Error(`netatlas cannot read its settings (${file}): ${reason}.`);

// The chart writes absolute paths; a relative one, as in a settings file kept beside the repository's tests, is read
// against the settings file's folder, as the registry's are.
it.each<[string, object, object]>([
  ['the paths the chart writes as they are', SETTINGS, SETTINGS],
  [
    'relative paths against the folder of the file',
    { ...SETTINGS, login: { ...PASSWORD_LOGIN, passwordFile: 'login/password' }, addedDir: 'added' },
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
  const written = { ...SETTINGS, login: { type: 'proxy', address: 'https://netatlas.test', writers: ['e2e-writer'] } };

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
  const file = settingsFileHolding({ ...SETTINGS, login });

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
  expect(parseSettings(JSON.stringify({ ...SETTINGS, tokenMinutes: written }), '/etc/netatlas').tokenMinutes).toBe(expected);
});

// tokenMinutes is how long the token of each cluster added on the page is asked to last (addedClusters.tokenMinutes):
// whole minutes, no fewer than the 10 a TokenRequest takes and no more than the day EKS grants. The chart refuses
// other values, so one here means the file was not written by the chart.
it.each<[string, object]>([
  ['9', { ...SETTINGS, tokenMinutes: 9 }],
  ['1441', { ...SETTINGS, tokenMinutes: 1441 }],
  ['10.5', { ...SETTINGS, tokenMinutes: 10.5 }],
  ['"60", a string', { ...SETTINGS, tokenMinutes: '60' }],
  ['left out', without('tokenMinutes')],
])('tokenMinutes %s stops the server with a reason naming the file', (_name, settings) => {
  const file = settingsFileHolding(settings);

  expect(() => loadSettings(file)).toThrow(unreadable(file, 'tokenMinutes is not a whole number from 10 to 1440'));
});

// netatlas reads the node agent's log in Kubescape's namespace, which the chart names (kubescape-operator.ksNamespace).
// The chart always writes it, so a file without it, or with a name no namespace can have, was not written by the chart.
it.each<[string, object, string]>([
  ['left out', without('kubescapeNamespace'), 'kubescapeNamespace is missing or empty'],
  ['empty', { ...SETTINGS, kubescapeNamespace: '' }, 'kubescapeNamespace is missing or empty'],
  ['Bad_Name, which no namespace can be named', { ...SETTINGS, kubescapeNamespace: 'Bad_Name' }, 'kubescapeNamespace is not a namespace name'],
])('kubescapeNamespace %s stops the server with a reason naming the file', (_name, settings, reason) => {
  const file = settingsFileHolding(settings);

  expect(() => loadSettings(file)).toThrow(unreadable(file, reason));
});

it("parseSettings reads Kubescape's namespace as the chart names it", () => {
  expect(parseSettings(JSON.stringify({ ...SETTINGS, kubescapeNamespace: 'security' }), '/etc/netatlas').kubescapeNamespace).toBe('security');
});
