import { randomBytes, timingSafeEqual } from 'node:crypto';
import { kubeRequester, secretPath, type KubeAnswer } from './kube-request';
import { podKubeConfig } from './logins/kubeconfig';
import { passwordOf, type Password, type PasswordDeps } from './password';
import { passwordText, secretFileReader } from './secret-file';
import { sessions } from './sessions';
import { serverSettings } from './settings';
import { createSignInLimiter, type SessionDeps } from './sign-in';

/**
 * A patch of one of the Secrets in netatlas's own namespace, with netatlas's own account: the password's, and the
 * record of each cluster added on the page. A JSON merge patch, unless `contentType` names another, writes the keys of
 * `body` and leaves the rest of the Secret as Helm made it, so two writers of different keys never overwrite each
 * other. A renewal sends a JSON patch, whose test op writes only over the record it renewed.
 */
export const patchOwnSecret = (path: string, body: unknown, contentType = 'application/merge-patch+json'): Promise<KubeAnswer> =>
  kubeRequester(podKubeConfig()).request('PATCH', path, { body, contentType });

/** Where `<release>-clusters` is, which keeps the record of each cluster added on the page: in netatlas's own namespace. */
export function clustersSecretPath(): string {
  const { namespace, clustersSecret } = serverSettings();
  return secretPath(namespace, clustersSecret);
}

/**
 * What the server's password is read and made with: the mounted file's text as passwordText takes it, netatlas's own
 * account for the patch, and Date's clock, which spaces the patches of a made password that was not kept.
 */
const passwordDeps: PasswordDeps = {
  read: secretFileReader(() => new Date(), passwordText),
  patch: patchOwnSecret,
  random: randomBytes,
  now: () => new Date(),
};

// On globalThis for the reason store.ts gives: start() makes the password from the instrumentation bundle, and the
// sign-in's route and every page must answer with that one until the mount shows it.
const PASSWORD = Symbol.for('netatlas.password');
const holder = globalThis as typeof globalThis & { [PASSWORD]?: Password };

/** The server's password. */
export function serverPassword(): Password {
  return (holder[PASSWORD] ??= passwordOf(serverSettings(), passwordDeps));
}

/** What the session routes and requireSession read: the server's settings, password and sessions. */
export const sessionDeps: SessionDeps = {
  get settings() {
    return serverSettings();
  },
  password: () => serverPassword().current(),
  sessions: sessions(),
  limiter: createSignInLimiter({ sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }),
  equal: timingSafeEqual,
  // A line names a session by its tag and a count of failures, never anything typed. With login.type proxy, the one
  // line is requireSession's count of the names the proxy's header gave that netatlas does not read, once a minute
  // while any came, never a value: it comes from the request.
  log: (line) => console.log(line),
};
