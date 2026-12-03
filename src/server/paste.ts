import { parse } from 'yaml';
import { field, isRecord, text } from '@/model/is-record';
import { LONGEST_TOKEN_BYTES, TOKEN_TOO_LONG } from './apply';
import { TOKEN_CHARACTERS } from './secret-file';

/** The pasted credential netatlas uses once: a token, or a client certificate with its key. */
export type PastedUser = { token: string } | { certData: string; keyData: string };

/** The few fields netatlas reads from a pasted kubeconfig. */
export interface Paste {
  server: string;
  caData: string;
  user: PastedUser;
}

// Each refusal names a field, never a value of the paste. The setup writes "setup failed: " before it.
const NOT_YAML = 'the kubeconfig is not YAML netatlas can read.';
const NO_CA = "the kubeconfig's cluster has no certificate-authority-data.";
const NO_CLUSTER_AND_USER = "the kubeconfig's current context names no cluster and user netatlas can read.";
const UNCARRIABLE = 'the token holds a character an Authorization header cannot carry.';
/** What the person can paste in place of a credential netatlas does not take. */
const PASTE_INSTEAD = 'Paste a token from it in the token box, or a kubeconfig with a token or a client certificate.';
const runsProgram = (program: string): string => `the kubeconfig runs a program (${program}) for its credential, which netatlas cannot run. ${PASTE_INSTEAD}`;
// An auth provider, such as oidc, may run no program (it holds and refreshes a token), so its sentence says only that
// netatlas does not use it.
const signsInThrough = (provider: string): string => `the kubeconfig signs in through an auth provider (${provider}), which netatlas does not use. ${PASTE_INSTEAD}`;
const namesFile = (key: string): string =>
  `the kubeconfig names a file (${key}), which netatlas cannot read from its pod. Paste one with the data inline: kubectl config view --minify --flatten`;
const setsUnused = (key: string): string => `the kubeconfig sets ${key}, which netatlas does not use. Paste one without it.`;

/** The program sentence names at most this much of the program's base name, and never its arguments or environment. */
const LONGEST_PROGRAM_NAME = 64;

// client-node would run these programs and read these files while it loaded the paste, which netatlas never lets it do.
const PROGRAMS = ['exec', 'auth-provider'];
const USER_FILES = ['token-file', 'tokenFile', 'client-certificate', 'client-key'];
const CLUSTER_FILES = ['certificate-authority'];
// netatlas would drop these settings, so a later read would act unlike the paste: refused, not ignored.
const USER_UNUSED = ['username', 'password', 'as', 'as-groups', 'as-uid', 'as-user-extra'];
const CLUSTER_UNUSED = ['proxy-url', 'tls-server-name'];

type Refused = { refused: string };

/** The first of `keys` that `record` sets: `kubectl config view` leaves out a field that is not set. */
const firstSet = (record: Record<string, unknown>, keys: readonly string[]): string | undefined =>
  keys.find((key) => Object.hasOwn(record, key) && record[key] !== null);

/** The `key` of the entry of `list` named `name`, as a kubeconfig lists its contexts, clusters and users. */
const named = (list: unknown, name: unknown, key: string): unknown =>
  Array.isArray(list) && typeof name === 'string' ? field(list.find((entry) => field(entry, 'name') === name), key) : undefined;

/**
 * The program a user runs, or the auth provider it signs in through: the base name of `exec`'s command or of
 * `auth-provider`'s name, else the field's own name.
 */
function programOf(user: Record<string, unknown>, key: string): string {
  const named = text(field(user[key], key === 'exec' ? 'command' : 'name'));
  return (text(named?.split(/[/\\]/).pop()) ?? key).slice(0, LONGEST_PROGRAM_NAME);
}

/**
 * A token an Authorization header can carry, or the refusal that names neither the token nor its length: the pasted
 * one, and the answer to a token request for netatlas's ServiceAccount, which a hostile API server chooses.
 */
export function tokenUser(token: string): { token: string } | Refused {
  if (Buffer.byteLength(token, 'utf8') > LONGEST_TOKEN_BYTES) return { refused: TOKEN_TOO_LONG };
  if (!TOKEN_CHARACTERS.test(token)) return { refused: UNCARRIABLE };
  return { token };
}

function clusterRefusal(cluster: Record<string, unknown>): string | undefined {
  const file = firstSet(cluster, CLUSTER_FILES);
  if (file !== undefined) return namesFile(file);
  if (cluster['insecure-skip-tls-verify'] === true) return setsUnused('insecure-skip-tls-verify');
  const unused = firstSet(cluster, CLUSTER_UNUSED);
  return unused === undefined ? undefined : setsUnused(unused);
}

function pastedUser(user: unknown): PastedUser | Refused {
  if (!isRecord(user)) return { refused: NO_CLUSTER_AND_USER };
  const program = firstSet(user, PROGRAMS);
  if (program !== undefined) {
    const name = programOf(user, program);
    return { refused: program === 'auth-provider' ? signsInThrough(name) : runsProgram(name) };
  }
  const file = firstSet(user, USER_FILES);
  if (file !== undefined) return { refused: namesFile(file) };
  const unused = firstSet(user, USER_UNUSED);
  if (unused !== undefined) return { refused: setsUnused(unused) };
  const token = text(user.token);
  if (token !== undefined) return tokenUser(token);
  const certData = text(user['client-certificate-data']);
  const keyData = text(user['client-key-data']);
  return certData !== undefined && keyData !== undefined ? { certData, keyData } : { refused: NO_CLUSTER_AND_USER };
}

/**
 * Reads a pasted kubeconfig field by field and never hands it to client-node, which would run its programs and read its
 * files. It reads only `current-context`, that context's `cluster` and `user`, the cluster's `server` and
 * `certificate-authority-data`, and the user's `token` or `client-certificate-data` with `client-key-data`; other
 * contexts, clusters and users are never read. A filled `tokenBox` replaces the user, so the user's program, files and
 * settings are not read then. A refusal is the reason alone, with no value of the paste.
 */
export function readPaste(pasted: string, tokenBox: string): Paste | Refused {
  let config: unknown;
  try {
    // maxAliasCount 0 refuses every alias. logLevel 'error' still throws on an error but logs no warning: yaml's
    // warnings quote the line they are about, which may hold a token.
    config = parse(pasted, { maxAliasCount: 0, logLevel: 'error' });
  } catch {
    return { refused: NOT_YAML };
  }
  if (!isRecord(config)) return { refused: NOT_YAML };
  const context = named(config.contexts, config['current-context'], 'context');
  const cluster = named(config.clusters, field(context, 'cluster'), 'cluster');
  const server = text(field(cluster, 'server'));
  if (!isRecord(cluster) || server === undefined) return { refused: NO_CLUSTER_AND_USER };
  const refusal = clusterRefusal(cluster);
  if (refusal !== undefined) return { refused: refusal };
  const caData = text(cluster['certificate-authority-data']);
  if (caData === undefined) return { refused: NO_CA };
  // A token pasted from a terminal keeps its line end.
  const box = tokenBox.trim();
  const user = box === '' ? pastedUser(named(config.users, field(context, 'user'), 'user')) : tokenUser(box);
  return 'refused' in user ? user : { server, caData, user };
}
