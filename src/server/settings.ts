import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isNamespaceName } from '@/model/format';
import { isRecord } from '@/model/is-record';
import { codeOf } from '@/model/status';
import { messageOf } from './message-of';

/** The sign-in with one username and one password. */
export interface PasswordLogin {
  type: 'password';
  /** The one username of the sign-in. */
  username: string;
  /** Whether netatlas makes the password on its first start, which it does when values give none. */
  makesPassword: boolean;
  /** The Secret that holds the password, which the messages name. */
  passwordSecret: string;
  /** Where the pod mounts that Secret's password. */
  passwordFile: string;
}

/** The sign-in through oauth2-proxy, which runs beside netatlas in its pod and names the person. */
export interface ProxyLogin {
  type: 'proxy';
  /** The address people open netatlas on, through the proxy. */
  address: string;
  /** The people who may change things with netatlas's own account; an empty list lets everyone the proxy lets in. */
  writers: readonly string[];
}

/** settings.json, which the chart writes into netatlas's ConfigMap beside the registry. */
export interface Settings {
  mode: 'writer' | 'viewer';
  release: string;
  namespace: string;
  login: PasswordLogin | ProxyLogin;
  /** How long the token of each cluster added on the page is asked to last, in minutes (addedClusters.tokenMinutes). */
  tokenMinutes: number;
  clustersSecret: string;
  addedDir: string;
  refusedNamespaces: readonly string[];
  hosts: readonly string[];
  /** Kubescape's namespace (kubescape-operator.ksNamespace): where netatlas reads the node agent's log, in every cluster. */
  kubescapeNamespace: string;
}

const DEFAULT_FILE = '/etc/netatlas/settings.json';
const NAMES = ['release', 'namespace', 'clustersSecret', 'addedDir', 'kubescapeNamespace'] as const;
const PASSWORD_NAMES = ['username', 'passwordSecret', 'passwordFile'] as const;
const LISTS = ['refusedNamespaces', 'hosts'] as const;
/** A TokenRequest takes no fewer than 10 minutes, and a day is the longest lifetime EKS grants. */
const TOKEN_MINUTES = { least: 10, most: 1440 } as const;

/** Why the settings cannot be read; loadSettings adds the file. */
class SettingsError extends Error {
  override name = 'SettingsError';
}

function fail(reason: string): never {
  throw new SettingsError(reason);
}

const isNameList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function json(source: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    return fail('it is not JSON');
  }
}

/** Each of `keys` in `raw` as a string that is not empty. `under` is the path of `raw` that a reason names first. */
function namesIn<K extends string>(raw: Record<string, unknown>, keys: readonly K[], under = ''): Record<K, string> {
  return Object.fromEntries(
    keys.map((key) => {
      const v = raw[key];
      if (typeof v !== 'string' || v === '') fail(`${under}${key} is missing or empty`);
      return [key, v];
    }),
  ) as Record<K, string>;
}

/** settings.json's login, read by its type: each type has its own fields, so a reason names the field under login. */
function loginOf(raw: unknown, file: (p: string) => string): Settings['login'] {
  const type = isRecord(raw) ? raw.type : undefined;
  if (!isRecord(raw) || (type !== 'password' && type !== 'proxy')) return fail('login.type is not password or proxy');
  if (type === 'proxy') {
    const { address } = namesIn(raw, ['address'], 'login.');
    const { writers } = raw;
    if (!isNameList(writers)) fail('login.writers is not a list of names');
    return { type, address, writers };
  }
  const { makesPassword } = raw;
  if (typeof makesPassword !== 'boolean') fail('login.makesPassword is not true or false');
  const names = namesIn(raw, PASSWORD_NAMES, 'login.');
  return { type, ...names, makesPassword, passwordFile: file(names.passwordFile) };
}

/**
 * Reads settings.json's text. Relative login.passwordFile and addedDir paths resolve against `baseDir`, as the
 * registry's do.
 */
export function parseSettings(source: string, baseDir: string): Settings {
  const raw = json(source);
  if (!isRecord(raw)) fail('it is not a JSON object');
  const { mode, tokenMinutes } = raw;
  if (mode !== 'writer' && mode !== 'viewer') fail('mode is not writer or viewer');
  // The file is mounted at run time, so the build must not trace these paths (registry.ts says why).
  const file = (p: string) => resolve(/* turbopackIgnore: true */ baseDir, p);
  const login = loginOf(raw.login, file);
  const names = namesIn(raw, NAMES);
  const lists = Object.fromEntries(
    LISTS.map((key) => {
      const v = raw[key];
      if (!isNameList(v)) fail(`${key} is not a list of names`);
      return [key, v];
    }),
  ) as Record<(typeof LISTS)[number], string[]>;
  if (typeof tokenMinutes !== 'number' || !Number.isInteger(tokenMinutes) || tokenMinutes < TOKEN_MINUTES.least || tokenMinutes > TOKEN_MINUTES.most)
    fail(`tokenMinutes is not a whole number from ${TOKEN_MINUTES.least} to ${TOKEN_MINUTES.most}`);
  // It goes into a path of every cluster's API server, so a name no namespace can have is refused here, once.
  if (!isNamespaceName(names.kubescapeNamespace)) fail('kubescapeNamespace is not a namespace name');
  return { mode, ...names, login, tokenMinutes, addedDir: file(names.addedDir), ...lists };
}

/**
 * The password login of `s`. The password code reads its fields through this, so a password path that runs with a
 * proxy login stops with a reason rather than reading fields that login does not have.
 */
export function passwordLoginOf(s: Settings): PasswordLogin {
  if (s.login.type !== 'password') throw new Error('netatlas reads no password with login.type proxy');
  return s.login;
}

/** NETATLAS_SETTINGS_FILE, else the chart's mount point: where the settings are, and beside them the rules files. */
export const settingsFile = (): string => resolve(/* turbopackIgnore: true */ process.env.NETATLAS_SETTINGS_FILE || DEFAULT_FILE);

/**
 * Reads the settings from `path`, else from settingsFile(). A file it cannot read stops the server, as a bad registry
 * does, with a reason that names the file.
 */
export function loadSettings(path?: string): Settings {
  const file = path === undefined ? settingsFile() : resolve(/* turbopackIgnore: true */ path);
  try {
    return parseSettings(readFileSync(/* turbopackIgnore: true */ file, 'utf8'), dirname(file));
  } catch (err) {
    const reason = err instanceof SettingsError ? err.message : codeOf(err) === 'ENOENT' ? 'there is no such file' : messageOf(err);
    throw new Error(`netatlas cannot read its settings (${file}): ${reason}.`);
  }
}

let settings: Settings | undefined;

/**
 * The settings the chart mounts, read at their first use rather than when this module loads, so that importing it, as
 * every page and route does, reads no file. It lives here rather than beside the session's deps so that src/proxy.ts,
 * which runs on every request, loads this file alone and not the Kubernetes client those deps bring.
 */
export function serverSettings(): Settings {
  return (settings ??= loadSettings());
}
