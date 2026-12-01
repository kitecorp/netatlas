import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { vi } from 'vitest';
import type { Settings } from './settings';
import { secretFile, unmountedFile } from './sources/fake-prometheus.fixture';

// What the session tests share. Nothing here loads a module of the sign-in at run time, so a test file can point the
// server at its settings before any of those modules loads.

/** settings.json as the chart writes it for a release t in the namespace default, with ingress.host netatlas.example.com. */
export const SETTINGS: Settings = {
  mode: 'writer',
  release: 't',
  namespace: 'default',
  username: 'admin',
  makesPassword: true,
  passwordSecret: 't-login',
  passwordFile: '/var/run/netatlas/login/password',
  clustersSecret: 't-clusters',
  addedDir: '/var/run/netatlas/added',
  refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'default'],
  hosts: ['t', 't.default.svc', 't.default.svc.cluster.local', 'netatlas.example.com'],
};

/** A password netatlas takes, made for each run and never written in the repository: 16 characters. */
export const madePassword = (): string => randomBytes(12).toString('base64url');

/** SETTINGS with the password file in a folder of its own, holding `text`, or missing when `text` is null. */
export function settingsHolding(text: string | null, changes: Partial<Settings> = {}): Settings {
  return { ...SETTINGS, ...changes, passwordFile: text === null ? unmountedFile('password') : secretFile('password', text) };
}

/**
 * Points NETATLAS_SETTINGS_FILE at a settings.json beside a password file holding a password made now, as the pod
 * mounts both. makesPassword is false and the password's Secret is t-login-values, as the chart renders them for
 * login.password, so nothing asks an API server for one; `changes` replace any field. `change` writes another password
 * into the file, as the kubelet does when the Secret changes.
 */
export function serverSettingsFile(changes: Partial<Settings> = {}): { password(): string; change(next: string): void } {
  let current = madePassword();
  const passwordFile = secretFile('password', current);
  const settingsFile = join(dirname(passwordFile), 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ ...SETTINGS, makesPassword: false, passwordSecret: 't-login-values', passwordFile, ...changes }));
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
