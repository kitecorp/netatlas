import { createHash } from 'node:crypto';
import { unreachableReason } from '@/model/status';
import { answerReason, secretPath, type KubeAnswer } from './kube-request';
import { passwordLoginOf, type Settings } from './settings';

/** The password a sign-in is compared with, as its SHA-256; or why nobody signs in. */
export type PasswordState = { kind: 'ok'; digest: Buffer } | { kind: 'refused'; message: string };

export interface PasswordDeps {
  /** The mounted file's text as passwordText (secret-file.ts) takes it; throws when there is no file. */
  read(path: string): string;
  /** A merge patch of the Secret at `path`, in netatlas's own namespace. */
  patch(path: string, body: unknown): Promise<KubeAnswer>;
  random: (n: number) => Buffer;
  /** The clock that spaces the patches of a made password the API server did not keep. */
  now: () => Date;
}

export interface Password {
  current(): PasswordState;
  /** Makes the password when netatlas makes it and the mount holds none. Never rejects: a failure shows in current(). */
  ensure(): Promise<void>;
}

/**
 * NIST SP 800-63B-4, section 3.1.1.2, asks a password used alone to be at least 15 characters long. Characters are
 * counted as code points in the file's text without one byte order mark at its start and one final line end
 * (passwordText), as the chart's validate.yaml counts login.password, so both refuse the same passwords.
 */
const SHORTEST = 15;
/** 18 random bytes: 24 base64url characters, 144 bits. */
const MADE_BYTES = 18;
/** A made password the API server did not keep is sent again at most this often, so a failing API server is not flooded. */
const KEEP_AGAIN_AFTER_MS = 60_000;

const digestOf = (password: string): Buffer => createHash('sha256').update(password).digest();

/**
 * The sign-in's password: the file the pod mounts from the password login's passwordSecret. It fails closed: a file
 * that is missing, empty, or holds fewer than 15 characters signs nobody in, since an empty stored password would match
 * an empty one typed. With the login's makesPassword, ensure() makes one when the mount holds none and patches it into
 * the Secret; until the kubelet shows it in the mount, current() answers with the one made, so a mount not updated yet
 * never reads as no password. Once the mount shows a password, the file alone counts. A patch the API server refused or
 * never answered leaves no password: current() answers why, and sends the same password again once a minute has passed
 * since the last patch, so a failure at start does not last until the pod restarts.
 */
export function passwordOf(s: Settings, deps: PasswordDeps): Password {
  let made: string | undefined;
  /** The made password the API server has not kept, and why: the sign-in's answer until a patch is kept. */
  let notKept: { password: string; reason: string } | undefined;
  /** When the last patch was sent, by deps.now(). */
  let lastSent = 0;
  // Read when a password is asked for, not here, so making this object with a proxy login reads nothing; asking it for
  // a password then stops with passwordLoginOf's reason.
  const login = () => passwordLoginOf(s);
  const mounted = (): string => {
    // Outside the try, which would read that reason as no file.
    const { passwordFile } = login();
    try {
      return deps.read(passwordFile);
    } catch {
      return '';
    }
  };
  const refused = (message: string): PasswordState => ({ kind: 'refused', message });
  /**
   * Patches `password` into the Secret and never rejects. The patch is sent before the first await, so a sign-in that
   * starts it waits on no timer. The same password every time: a patch the API server kept but whose answer was lost
   * is then the password the mount shows.
   */
  const keep = async (password: string): Promise<void> => {
    const secret = secretPath(s.namespace, login().passwordSecret);
    lastSent = deps.now().getTime();
    let answer: KubeAnswer;
    try {
      answer = await deps.patch(secret, {
        data: { password: Buffer.from(password).toString('base64') },
      });
    } catch (err) {
      answer = { type: 'failed', reason: unreachableReason(err) };
    }
    if (answer.type === 'ok') {
      made = password;
      notKept = undefined;
    } else notKept = { password, reason: answerReason(answer) };
  };
  return {
    current() {
      const text = mounted();
      if (text !== '') {
        made = undefined;
        notKept = undefined;
      }
      const password = text === '' ? made : text;
      if (password === undefined && notKept !== undefined) {
        const { reason } = notKept;
        if (deps.now().getTime() - lastSent >= KEEP_AGAIN_AFTER_MS) void keep(notKept.password);
        // The failed patch's reason, as before the retry: what the retry answers is read by the next sign-in.
        return refused(`netatlas has no password yet: ${reason}. Set login.password or login.existingSecret.`);
      }
      if (password === undefined || [...password].length < SHORTEST)
        return refused(`netatlas's password in ${login().passwordSecret} is missing or shorter than ${SHORTEST} characters. Set one of ${SHORTEST} or more.`);
      return { kind: 'ok', digest: digestOf(password) };
    },
    async ensure() {
      if (!login().makesPassword || mounted() !== '') return;
      await keep(deps.random(MADE_BYTES).toString('base64url'));
    },
  };
}
