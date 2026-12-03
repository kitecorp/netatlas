import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ATLAS_A } from '../../e2e/kind/kube';

// The server runs node and nothing else, so the image carries no shell: without one, a whole class of findings in the
// image's scan is gone, and a person who needs to look around uses kubectl debug with an image of their own. These rows
// read netatlas's container in atlas-a, the release scripts/e2e/install.sh installs, as a person reaches it with kubectl
// exec. Each exec only reads: it changes nothing in the cluster.

/** kubectl exec of `command` in netatlas's container, read as [exit status, stdout, the runtime's reason or stderr]. */
function exec(...command: string[]) {
  const run = spawnSync('kubectl', ['--context', ATLAS_A, '--namespace', 'netatlas', 'exec', 'deploy/netatlas', '--container', 'netatlas', '--', ...command], {
    encoding: 'utf8',
  });
  return [run.status, run.stdout, reasonOf(run.stderr)];
}

/**
 * Why the runtime could not start a program, without what kubectl and containerd put before it ("error: Internal error
 * occurred: ... failed to start exec "<id>": OCI runtime exec failed: exec failed: unable to start container process: "),
 * whose exec id changes with every exec. Measured on atlas-a, kind's containerd 2.3.4: a program looked up in $PATH reads
 * `exec: "<name>": executable file not found in $PATH`, one named by its path `exec: "<path>": stat <path>: no such file
 * or directory`. Any other stderr comes back whole, so a failure shows what kubectl said.
 */
const reasonOf = (stderr: string) => stderr.match(/unable to start container process: (.*)$/m)?.[1] ?? stderr.trim();

/**
 * The entries of each folder given as an argument, sorted, as a node script that runs in the container: a JSON object
 * from each folder to its entries. A folder that does not exist prints as one with no entry.
 */
const ENTRIES = `
const fs = require('node:fs');
const entries = Object.fromEntries(
  process.argv.slice(1).map((dir) => {
    try {
      return [dir, fs.readdirSync(dir).sort()];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return [dir, []];
    }
  }),
);
process.stdout.write(JSON.stringify(entries));
`;

describe("netatlas's container in atlas-a", () => {
  // The control: exec itself works, so a refusal below is the runtime's answer about the program.
  it('runs node, which prints what it is asked to', () => {
    expect(exec('node', '-e', "process.stdout.write('netatlas-exec')")).toStrictEqual([0, 'netatlas-exec', '']);
  });

  it.each<[string, string[], string]>([
    ['sh, looked up in $PATH', ['sh', '-c', 'true'], 'exec: "sh": executable file not found in $PATH'],
    ['/bin/sh', ['/bin/sh', '-c', 'true'], 'exec: "/bin/sh": stat /bin/sh: no such file or directory'],
    ['/bin/busybox', ['/bin/busybox', 'true'], 'exec: "/bin/busybox": stat /bin/busybox: no such file or directory'],
  ])('cannot start %s', (_name, command, reason) => {
    expect(exec(...command)).toStrictEqual([1, '', reason]);
  });

  // The rows above name three programs, so a shell at another path or from another package would pass them. This row
  // needs no names: the four program folders hold nothing, neither a program nor a link left by one that is gone.
  it('holds no entry in /bin, /sbin, /usr/bin or /usr/sbin', () => {
    expect(exec('node', '-e', ENTRIES, '/bin', '/sbin', '/usr/bin', '/usr/sbin')).toStrictEqual([0, '{"/bin":[],"/sbin":[],"/usr/bin":[],"/usr/sbin":[]}', '']);
  });
});
