import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isRecord } from '@/model/is-record';
import { codeOf } from '@/model/status';
import { messageOf } from './message-of';

/** settings.json, which the chart writes into netatlas's ConfigMap beside the registry. */
export interface Settings {
  mode: 'writer' | 'viewer';
  release: string;
  namespace: string;
  /** The one username of the sign-in. */
  username: string;
  /** Whether netatlas makes the password on its first start, which it does when values give none. */
  makesPassword: boolean;
  /** The Secret that holds the password, which the messages name. */
  passwordSecret: string;
  /** Where the pod mounts that Secret's password. */
  passwordFile: string;
  clustersSecret: string;
  addedDir: string;
  refusedNamespaces: readonly string[];
  hosts: readonly string[];
}

const DEFAULT_FILE = '/etc/netatlas/settings.json';
const NAMES = ['release', 'namespace', 'username', 'passwordSecret', 'passwordFile', 'clustersSecret', 'addedDir'] as const;
const LISTS = ['refusedNamespaces', 'hosts'] as const;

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

/** Reads settings.json's text. Relative passwordFile and addedDir paths resolve against `baseDir`, as the registry's do. */
export function parseSettings(source: string, baseDir: string): Settings {
  const raw = json(source);
  if (!isRecord(raw)) fail('it is not a JSON object');
  const { mode, makesPassword } = raw;
  if (mode !== 'writer' && mode !== 'viewer') fail('mode is not writer or viewer');
  if (typeof makesPassword !== 'boolean') fail('makesPassword is not true or false');
  const names = Object.fromEntries(
    NAMES.map((key) => {
      const v = raw[key];
      if (typeof v !== 'string' || v === '') fail(`${key} is missing or empty`);
      return [key, v];
    }),
  ) as Record<(typeof NAMES)[number], string>;
  const lists = Object.fromEntries(
    LISTS.map((key) => {
      const v = raw[key];
      if (!isNameList(v)) fail(`${key} is not a list of names`);
      return [key, v];
    }),
  ) as Record<(typeof LISTS)[number], string[]>;
  // The file is mounted at run time, so the build must not trace these paths (registry.ts says why).
  const file = (p: string) => resolve(/* turbopackIgnore: true */ baseDir, p);
  return { mode, makesPassword, ...names, passwordFile: file(names.passwordFile), addedDir: file(names.addedDir), ...lists };
}

/** NETATLAS_SETTINGS_FILE, else the chart's mount point: where the settings are, and beside them both rules files. */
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
