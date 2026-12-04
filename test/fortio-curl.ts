import { spawnSync } from 'node:child_process';

/**
 * What `pod` in `namespace` of the kubectl context `context` gets from `url`, as [HTTP status, why there was none]: fortio
 * curl with a 5 s connection and read timeout (-timeout, from fortio 1.76.0's own help). Measured with that fortio: a 2xx
 * prints its status line on stderr and exits 0; any other answer exits 1 with the log line "Error status <n>", and no
 * connection made gives "Error status -1" after an "Unable to connect" line whose err ends with the reason, "i/o
 * timeout" when nothing answered in time. A module of its own, so that every battery test that asks what a pod reaches
 * reads those answers the one way; the pod runs the battery's fortio image, FORTIO_IMAGE in scripts/e2e/images.sh.
 *
 * `flags` go to fortio curl before the address. `-payload <text>` makes it send a POST with that body: fortio 1.76.0
 * sends POST whenever a payload is set and no -X names another method (HTTPOptions.Method in fhttp/http_client.go, and
 * the -X flag's help in bincommon/commonflags.go, at the tag v1.76.0).
 */
export function fortioCurl(context: string, namespace: string, pod: string, url: string, flags: readonly string[] = []): [number, string] {
  const run = spawnSync('kubectl', ['--context', context, '--namespace', namespace, 'exec', pod, '--', 'fortio', 'curl', '-timeout', '5s', ...flags, url], { encoding: 'utf8' });
  const status = /^HTTP\/1\.1 (\d{3})/m.exec(run.stderr)?.[1] ?? /"msg":"Error status (-?\d+)"/.exec(run.stderr)?.[1];
  if (status === undefined) throw new Error(`fortio curl gave no status: ${run.stderr}`);
  return [Number(status), /"msg":"Unable to connect".*"err":"[^"]*: ([^"]+)"/.exec(run.stderr)?.[1] ?? ''];
}
