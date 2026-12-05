import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { vi } from 'vitest';
import type { PasswordLogin, ProxyLogin, Settings } from './settings';
import type { SignedIn } from './signed-in';
import { secretFile, unmountedFile } from './sources/fake-prometheus.fixture';

// What the session tests share. Nothing here loads a module of the sign-in at run time, so a test file can point the
// server at its settings before any of those modules loads.

/** The sign-in of SETTINGS: the password form, with the password netatlas makes on its first start. */
export const PASSWORD_LOGIN: PasswordLogin = {
  type: 'password',
  username: 'admin',
  makesPassword: true,
  passwordSecret: 't-login',
  passwordFile: '/var/run/netatlas/login/password',
};

/**
 * The sign-in through oauth2-proxy that every proxy test file hoists as serverSettingsFile({ login: PROXY_LOGIN }): one
 * writer, so e2e-writer may change things with netatlas's own account and e2e-reader, who signs in too, may not.
 */
export const PROXY_LOGIN: ProxyLogin = { type: 'proxy', address: 'https://netatlas.test', writers: ['e2e-writer'] };

/**
 * settings.json as the chart writes it for a release t in the namespace default, with ingress.host netatlas.example.com
 * and Kubescape's namespace at its default, kubescape.
 */
export const SETTINGS: Settings = {
  mode: 'writer',
  release: 't',
  namespace: 'default',
  login: PASSWORD_LOGIN,
  tokenMinutes: 1440,
  clustersSecret: 't-clusters',
  addedDir: '/var/run/netatlas/added',
  refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
  hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example.com'],
  kubescapeNamespace: 'kubescape',
  krane: { customRules: null, allowList: { global: {}, common: {}, cluster: {} } },
};

/** krane.customRules and krane.allowList as settings.json holds them: the chart writes each value's text as given. */
export interface KraneTexts {
  readonly customRules: string;
  readonly allowList: string;
}

/** Krane's two values as the chart writes them when neither is given: two empty texts, no custom rule and no name allowed. */
export const NO_KRANE_TEXTS: KraneTexts = { customRules: '', allowList: '' };

/**
 * `settings` as settings.json holds them, with `krane` as its texts: the server parses the texts when it reads the file,
 * so the settings it gives back hold what they parse to, which SETTINGS shows for two empty texts.
 */
export const writtenSettings = (settings: object, krane: KraneTexts = NO_KRANE_TEXTS): object => ({ ...settings, krane });

/** A password netatlas takes, made for each run and never written in the repository: 16 characters. */
export const madePassword = (): string => randomBytes(12).toString('base64url');

/**
 * SETTINGS with the password file in a folder of its own, holding `text`, or missing when `text` is null. `changes`
 * replace other fields of the password login, the only login that has a password file.
 */
export function settingsHolding(text: string | null, changes: Partial<Pick<PasswordLogin, 'username' | 'makesPassword' | 'passwordSecret'>> = {}): Settings {
  return { ...SETTINGS, login: { ...PASSWORD_LOGIN, ...changes, passwordFile: text === null ? unmountedFile('password') : secretFile('password', text) } };
}

/**
 * Points NETATLAS_SETTINGS_FILE at a settings.json beside a password file holding a password made now, as the pod
 * mounts both. The login's makesPassword is false and its password's Secret is t-login-values, as the chart renders
 * them for login.password, so nothing asks an API server for one; `changes` replace any field, the whole login
 * included; `krane` gives Krane's two values as the texts the chart writes, which the file holds in place of a parsed
 * `krane` of `changes`. `change` writes another password into the file, as the kubelet does when the Secret changes.
 */
export function serverSettingsFile(changes: Partial<Settings> = {}, krane: KraneTexts = NO_KRANE_TEXTS): { password(): string; change(next: string): void } {
  let current = madePassword();
  const passwordFile = secretFile('password', current);
  const settingsFile = join(dirname(passwordFile), 'settings.json');
  const login: PasswordLogin = { ...PASSWORD_LOGIN, makesPassword: false, passwordSecret: 't-login-values', passwordFile };
  writeFileSync(settingsFile, JSON.stringify(writtenSettings({ ...SETTINGS, login, ...changes }, krane)));
  vi.stubEnv('NETATLAS_SETTINGS_FILE', settingsFile);
  return {
    password: () => current,
    change(next) {
      writeFileSync(passwordFile, next);
      current = next;
    },
  };
}

// The URL's host is none of the loopback names, so a cookie that leaves out Secure for Host: localhost:3000 shows that
// the Host header decided it.
const SESSION_URL = 'http://netatlas.test/api/session';
const cookieHeader = (cookie: string) => ({ cookie: `netatlas-session=${cookie}` });

/** POST /api/session as the sign-in page sends it. `host` is the Host header, `cookie` a session cookie the browser still holds. */
export function signInRequest(o: { username?: string; password: string; host?: string; cookie?: string }): Request {
  return new Request(SESSION_URL, {
    method: 'POST',
    headers: { host: o.host ?? 'localhost:3000', 'content-type': 'application/json', ...(o.cookie === undefined ? {} : cookieHeader(o.cookie)) },
    body: JSON.stringify({ username: o.username ?? 'admin', password: o.password }),
  });
}

/** DELETE /api/session with the session's cookie. */
export const signOutRequest = (cookie: string): Request => new Request(SESSION_URL, { method: 'DELETE', headers: { host: 'localhost:3000', ...cookieHeader(cookie) } });

/** A GET of `url` that carries the session's cookie, as the browser sends it. */
export const withSession = (url: string, cookie: string): Request => new Request(url, { headers: { host: 'localhost:3000', ...cookieHeader(cookie) } });

/**
 * The SignedIn requireSession gives a request that oauth2-proxy forwards for `user`, whom it names in X-Forwarded-User;
 * a refusal stops the row, naming its status. requireSession is loaded at the call, so importing this file still loads
 * no module of the sign-in.
 */
export async function signedInAs(user: string): Promise<SignedIn> {
  const { requireSession } = await import('./signed-in');
  const made = await requireSession(new Request('http://localhost:3000/api/clusters', { headers: { host: 'localhost:3000', 'x-forwarded-user': user } }));
  if (made instanceof Response) throw new Error(`requireSession answered ${made.status} to ${user}`);
  return made;
}

/** The body as JSON, the text when it is not JSON, null when it is empty. */
export async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** What a session route's answer says, each part a row compares. */
export interface Answer {
  status: number;
  cacheControl: string | null;
  cookies: string[];
  retryAfter: string | null;
  body: unknown;
}

export async function answerOf(response: Response): Promise<Answer> {
  return {
    status: response.status,
    cacheControl: response.headers.get('cache-control'),
    cookies: response.headers.getSetCookie(),
    retryAfter: response.headers.get('retry-after'),
    body: await bodyOf(response),
  };
}

/** The value of the session cookie a sign-in set. A sign-in that set none stops the row, naming its status. */
export function cookieOf(response: Response): string {
  const value = /^netatlas-session=([^;]+)/.exec(response.headers.getSetCookie()[0] ?? '')?.[1];
  if (value === undefined) throw new Error(`the sign-in answered ${response.status} and set no session cookie`);
  return value;
}

/** The name a log line gives a session: the first 8 hex characters of its cookie's SHA-256. */
export const tagOf = (cookie: string): string => createHash('sha256').update(cookie).digest('hex').slice(0, 8);
