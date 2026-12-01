import { afterEach, expect, it, vi } from 'vitest';
import { readPaste } from './paste';
import { pastedKubeconfig, SETUP_CA as CA } from './setup.fixture';

// A pasted kubeconfig is read field by field and never handed to client-node, which would run its programs and read its
// files. Every value below is a placeholder that nothing accepts: the certificate fields hold base64 of short texts, which
// no TLS library reads as a certificate or a key.
const CERT = Buffer.from('cert-under-test').toString('base64');
const KEY = Buffer.from('key-under-test').toString('base64');

const CLUSTER = ['server: https://h:6443', `certificate-authority-data: ${CA}`];
const TOKEN_USER = ['token: paste-under-test'];
const exec = (command: string): string[] => [
  'exec:',
  '  apiVersion: client.authentication.k8s.io/v1beta1',
  `  command: ${command}`,
  '  args: [eks, get-token, --cluster-name, prod]',
  '  env:',
  '  - name: AWS_PROFILE',
  '    value: profile-under-test',
];
const AUTH_PROVIDER = ['auth-provider:', '  name: gcp', '  config:', '    cmd-path: /usr/lib/google-cloud-sdk/bin/gcloud', '    cmd-args: config config-helper --format=json'];

/** The current context is the second of three; the other two carry what a paste may not, and are never read. */
const THREE_CONTEXTS = [
  'apiVersion: v1',
  'kind: Config',
  'current-context: b',
  'contexts:',
  '- name: a',
  '  context:',
  '    cluster: cluster-a',
  '    user: user-a',
  '- name: b',
  '  context:',
  '    cluster: cluster-b',
  '    user: user-b',
  '- name: c',
  '  context:',
  '    cluster: cluster-c',
  '    user: user-c',
  'clusters:',
  '- name: cluster-a',
  '  cluster:',
  '    server: https://a.example:6443',
  '    insecure-skip-tls-verify: true',
  '- name: cluster-b',
  '  cluster:',
  ...CLUSTER.map((line) => `    ${line}`),
  '- name: cluster-c',
  '  cluster:',
  '    server: https://c.example:6443',
  `    certificate-authority-data: ${CA}`,
  '    proxy-url: http://proxy.example:3128',
  'users:',
  '- name: user-a',
  '  user:',
  ...exec('/usr/local/bin/aws').map((line) => `    ${line}`),
  '- name: user-b',
  '  user:',
  '    token: paste-under-test',
  '- name: user-c',
  '  user:',
  '    token-file: /var/run/secrets/kubernetes.io/serviceaccount/token',
  '',
].join('\n');

/** The token holds an anchor that a second user repeats through an alias. */
const ALIASED = `${pastedKubeconfig({ user: ['token: &a paste-under-test'] })}${['- name: copy', '  user:', '    token: *a', ''].join('\n')}`;

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const program = (name: string): string =>
  `the kubeconfig runs a program (${name}) for its credential, which netatlas cannot run. Paste a token from it in the token box, or a kubeconfig with a token or a client certificate.`;
// An auth provider, such as oidc, may run no program (it holds and refreshes a token), so its sentence says only that
// netatlas does not use it, with the same advice.
const provider = (name: string): string =>
  `the kubeconfig signs in through an auth provider (${name}), which netatlas does not use. Paste a token from it in the token box, or a kubeconfig with a token or a client certificate.`;
const file = (field: string): string =>
  `the kubeconfig names a file (${field}), which netatlas cannot read from its pod. Paste one with the data inline: kubectl config view --minify --flatten`;
const unused = (field: string): string => `the kubeconfig sets ${field}, which netatlas does not use. Paste one without it.`;
const NOT_YAML = 'the kubeconfig is not YAML netatlas can read.';
const NO_CA = "the kubeconfig's cluster has no certificate-authority-data.";
const NO_CLUSTER_AND_USER = "the kubeconfig's current context names no cluster and user netatlas can read.";
const UNCARRIABLE = 'the token holds a character an Authorization header cannot carry.';
const TOO_LONG = 'the token is longer than any Kubernetes token.';

const PASTED = { server: 'https://h:6443', caData: CA, user: { token: 'paste-under-test' } };
const FROM_THE_BOX = { server: 'https://h:6443', caData: CA, user: { token: 'token-under-test' } };

/**
 * The values of the paste and of the token box that `outcome` repeats. A value is what follows `key: `, a `- item`, or an
 * item of a `[a, b]` list, with an anchor or alias mark taken off. The program and auth provider sentences name the
 * program or the provider in parentheses by design, so a value written there whole is not counted.
 */
function repeatedValues(outcome: unknown, paste: string, box: string): string[] {
  const shown = JSON.stringify(outcome);
  const values = paste.split(/\r?\n/).flatMap((line) => {
    const value = (/^[\s-]*[\w-]+:\s+(.+)$/.exec(line) ?? /^\s*-\s+(.+)$/.exec(line))?.[1]?.replace(/^[&*]\w+\s*/, '').trim() ?? '';
    return value.startsWith('[') ? value.slice(1, -1).split(',').map((item) => item.trim()) : [value];
  });
  return [...values, box].filter((value) => value !== '' && shown.includes(value) && !shown.includes(`(${value})`));
}

it.each<[string, string, string, string]>([
  ['exec', pastedKubeconfig({ user: exec('/usr/local/bin/aws') }), '', program('aws')],
  ['exec, its 70-character base name cut to 64', pastedKubeconfig({ user: exec(`/opt/bin/${'p'.repeat(70)}`) }), '', program('p'.repeat(64))],
  ['auth-provider', pastedKubeconfig({ user: AUTH_PROVIDER }), '', provider('gcp')],
  ['token-file', pastedKubeconfig({ user: [...TOKEN_USER, 'token-file: /var/run/secrets/kubernetes.io/serviceaccount/token'] }), '', file('token-file')],
  ['tokenFile', pastedKubeconfig({ user: [...TOKEN_USER, 'tokenFile: /var/run/secrets/kubernetes.io/serviceaccount/token'] }), '', file('tokenFile')],
  ['certificate-authority', pastedKubeconfig({ cluster: [...CLUSTER, 'certificate-authority: /etc/kubernetes/pki/ca.crt'] }), '', file('certificate-authority')],
  ['client-certificate', pastedKubeconfig({ user: [...TOKEN_USER, 'client-certificate: /etc/kubernetes/pki/client.crt'] }), '', file('client-certificate')],
  ['client-key', pastedKubeconfig({ user: [...TOKEN_USER, 'client-key: /etc/kubernetes/pki/client.key'] }), '', file('client-key')],
  ['insecure-skip-tls-verify: true', pastedKubeconfig({ cluster: [...CLUSTER, 'insecure-skip-tls-verify: true'] }), '', unused('insecure-skip-tls-verify')],
  ['proxy-url', pastedKubeconfig({ cluster: [...CLUSTER, 'proxy-url: http://proxy.example:3128'] }), '', unused('proxy-url')],
  ['tls-server-name', pastedKubeconfig({ cluster: [...CLUSTER, 'tls-server-name: api.example'] }), '', unused('tls-server-name')],
  ['username', pastedKubeconfig({ user: [...TOKEN_USER, 'username: someone'] }), '', unused('username')],
  ['password', pastedKubeconfig({ user: [...TOKEN_USER, 'password: secret-under-test'] }), '', unused('password')],
  ['as', pastedKubeconfig({ user: [...TOKEN_USER, 'as: someone'] }), '', unused('as')],
  ['as-groups', pastedKubeconfig({ user: [...TOKEN_USER, 'as-groups: [some-group]'] }), '', unused('as-groups')],
  ['as-uid', pastedKubeconfig({ user: [...TOKEN_USER, 'as-uid: some-uid'] }), '', unused('as-uid')],
  ['as-user-extra', pastedKubeconfig({ user: [...TOKEN_USER, 'as-user-extra:', '  scopes: [some-scope]'] }), '', unused('as-user-extra')],
  ['no certificate-authority-data', pastedKubeconfig({ cluster: ['server: https://h:6443'] }), '', NO_CA],
  ['an alias', ALIASED, '', NOT_YAML],
  ['an unclosed {', '{', '', NOT_YAML],
  ['a current context that is not there', pastedKubeconfig().replace('current-context: pasted-context', 'current-context: elsewhere'), '', NO_CLUSTER_AND_USER],
  ['a client certificate without its key', pastedKubeconfig({ user: [`client-certificate-data: ${CERT}`] }), '', NO_CLUSTER_AND_USER],
  ['a token with a space', pastedKubeconfig({ user: ['token: paste-under test'] }), '', UNCARRIABLE],
  ['a token box of 16,385 bytes', pastedKubeconfig(), 't'.repeat(16_385), TOO_LONG],
  ['a token box with a space', pastedKubeconfig({ user: exec('/usr/local/bin/aws') }), 'token-under test', UNCARRIABLE],
])('refuses %s, and repeats no value of the paste', (_name, paste, box, reason) => {
  const outcome = readPaste(paste, box);

  expect([outcome, repeatedValues(outcome, paste, box)]).toStrictEqual([{ refused: reason }, []]);
});

it.each<[string, string, string, unknown]>([
  ['a token', pastedKubeconfig(), '', PASTED],
  ['a client certificate and its key', pastedKubeconfig({ user: [`client-certificate-data: ${CERT}`, `client-key-data: ${KEY}`] }), '', { server: 'https://h:6443', caData: CA, user: { certData: CERT, keyData: KEY } }],
  ['exec, with the token box filled', pastedKubeconfig({ user: exec('/usr/local/bin/aws') }), 'token-under-test', FROM_THE_BOX],
  ['auth-provider, with the token box filled', pastedKubeconfig({ user: AUTH_PROVIDER }), 'token-under-test', FROM_THE_BOX],
  ['a token, which a filled token box replaces', pastedKubeconfig(), 'token-under-test', FROM_THE_BOX],
  ['a token box of 16,384 bytes', pastedKubeconfig({ user: exec('/usr/local/bin/aws') }), 't'.repeat(16_384), { ...FROM_THE_BOX, user: { token: 't'.repeat(16_384) } }],
  ['three contexts, the current one alone', THREE_CONTEXTS, '', PASTED],
  ['CRLF line ends, as LF', pastedKubeconfig().replaceAll('\n', '\r\n'), '', PASTED],
  ['a leading byte order mark, as without', `${BYTE_ORDER_MARK}${pastedKubeconfig()}`, '', PASTED],
])('reads %s', (_name, paste, box, expected) => {
  expect(readPaste(paste, box)).toStrictEqual(expected);
});

const unhooks: (() => void)[] = [];
afterEach(() => {
  for (const unhook of unhooks.splice(0)) unhook();
});

// The YAML parser's warnings quote the line they are about, and Node writes a warning to the pod's log: an unknown tag on
// the token line would put the token there. Warnings arrive on a later tick in the order they were emitted, so once the
// row's own marker warning has arrived, any warning the read emitted has arrived too.
it("logs nothing of a paste the YAML parser warns about, so the token stays out of the pod's log", async () => {
  const warned: string[] = [];
  const onWarning = (warning: Error): void => {
    warned.push(warning.message);
  };
  process.on('warning', onWarning);
  const written = vi.spyOn(process.stderr, 'write');
  unhooks.push(
    () => process.off('warning', onWarning),
    () => written.mockRestore(),
  );

  const outcome = readPaste(pastedKubeconfig({ user: ['token: !unknown paste-under-test'] }), '');
  process.emitWarning('marker-under-test');
  await vi.waitFor(() => expect(warned).toContain('marker-under-test'));

  const writtenWithToken = written.mock.calls.filter(([chunk]) => String(chunk).includes('paste-under-test'));
  expect([outcome, warned, writtenWithToken]).toStrictEqual([PASTED, ['marker-under-test'], []]);
});
