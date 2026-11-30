import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

// Every job of this repository runs on its maintainer's own runners: ephemeral arm64 machines that each run one job,
// asked for by the one label below and by no other. A job that names a GitHub-hosted runner would run there instead.
const LABEL = 'netatlas-arm64';
const folder = '.github/workflows';
const workflows = readdirSync(folder)
  .filter((name) => /\.ya?ml$/.test(name))
  .sort()
  .map((name) => ({ name, text: readFileSync(join(folder, name), 'utf8') }));

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

/** Every job of a workflow, named by its file and its id, with its steps in order. */
function jobs(workflow: { name: string; text: string }) {
  const parsed = parse(workflow.text) as { jobs: Record<string, { steps?: Step[] }> };
  return Object.entries(parsed.jobs).map(([id, { steps: list = [] }]) => ({ job: `${workflow.name} ${id}`, steps: list }));
}

/** Every step of every job of a workflow, named by its file, its job and its action or its name. */
function steps(workflow: { name: string; text: string }) {
  return jobs(workflow).flatMap(({ job, steps: list }) =>
    list.map((step) => ({ step: `${job} ${step.uses?.split('@')[0] ?? step.name}`, uses: step.uses ?? '', with: step.with ?? {} })),
  );
}

const allSteps = workflows.flatMap(steps);
const workflow = (name: string) => workflows.find((found) => found.name === name) ?? { name, text: 'jobs: {}' };

// The sweep, line by line: a hosted runner's label; the three triggers that run a workflow with the base repository's
// token and secrets for code someone outside it brings; and Playwright's two installs of system libraries, which use
// apt.
it("no workflow line names a hosted runner, a trigger that runs with the base repository's rights, or an apt install", () => {
  const sweep = /runs-on: *(ubuntu|windows|macos)|pull_request_target|workflow_run|issue_comment|--with-deps|install-deps/;
  const found = workflows.flatMap(({ name, text }) =>
    text.split('\n').flatMap((line, index) => (sweep.test(line) ? [`${name}:${index + 1}: ${line.trim()}`] : [])),
  );
  expect(found).toStrictEqual([]);
});

// The same rule read from the YAML, so a list, an expression or a job without runs-on cannot pass by its spelling. The
// second assertion fails when no job is read at all, which the first one would let pass.
it(`every job of every workflow asks for ${LABEL} alone`, () => {
  const jobs = workflows.flatMap(({ name, text }) =>
    Object.entries((parse(text) as { jobs: Record<string, { 'runs-on'?: unknown }> }).jobs).map(([id, job]) => ({
      job: `${name} ${id}`,
      runsOn: job['runs-on'],
    })),
  );
  expect(jobs.filter(({ runsOn }) => runsOn !== LABEL)).toStrictEqual([]);
  expect([...new Set(jobs.map(({ runsOn }) => runsOn))]).toStrictEqual([LABEL]);
});

/** Whether a step reads GitHub's Actions cache, by default or as asked, and so runs what an earlier run left there. */
function readsTheCache({ uses, with: inputs }: { uses: string; with: Record<string, unknown> }) {
  return (
    (uses.startsWith('docker/setup-buildx-action@') && inputs.version !== undefined && inputs['cache-binary'] !== false) ||
    inputs['cache-from'] !== undefined ||
    (uses.startsWith('actions/setup-node@') && inputs.cache !== undefined) ||
    uses.startsWith('actions/cache@') ||
    uses.startsWith('actions/cache/') ||
    (uses.startsWith('docker/setup-qemu-action@') && inputs['cache-image'] !== false)
  );
}

// A tag run restores the cache of its tag and of the default branch, and code in any master run can write the default
// branch's entries. The release pushes the image and the chart with a token that may write packages, so it runs nothing
// that GitHub's cache holds.
it("the release reads nothing from GitHub's cache", () => {
  expect(steps(workflow('release.yml')).filter(readsTheCache).map(({ step }) => step)).toStrictEqual([]);
});

// setup-qemu runs its image privileged, and with its image cache it falls back to a cached copy when the pull by digest
// fails; without it a failed pull fails the step.
it('every setup-qemu step pulls its image and keeps no copy in the cache', () => {
  const qemu = allSteps.filter(({ uses }) => uses.startsWith('docker/setup-qemu-action@'));
  expect(qemu.map(({ step, with: inputs }) => ({ step, cacheImage: inputs['cache-image'] }))).toStrictEqual([
    { step: 'ci.yml package docker/setup-qemu-action', cacheImage: false },
  ]);
});

// Every pull request Dependabot opens runs on the pool as soon as it is opened. A compromised release of an action or an
// image is mostly found within days, so Dependabot waits a week before it proposes one.
it('every Dependabot entry waits 7 days before it proposes a release', () => {
  const { updates } = parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: { 'package-ecosystem': string; cooldown?: unknown }[] };
  expect(updates.map((update) => ({ ecosystem: update['package-ecosystem'], cooldown: update.cooldown }))).toStrictEqual([
    { ecosystem: 'docker', cooldown: { 'default-days': 7 } },
    { ecosystem: 'github-actions', cooldown: { 'default-days': 7 } },
  ]);
});

// setup-buildx starts its builder from a BuildKit image, which runs privileged and builds the image the release pushes.
// Named by a tag, whoever moves the tag changes that code, so each step names the image by version and digest.
it('every setup-buildx step starts BuildKit from an image named by version and digest', () => {
  const pinned = /^image=moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/;
  const buildx = allSteps.filter(({ uses }) => uses.startsWith('docker/setup-buildx-action@'));
  expect(buildx.map(({ step, with: inputs }) => ({ step, pinned: pinned.test(String(inputs['driver-opts'] ?? '')) }))).toStrictEqual([
    { step: 'ci.yml package docker/setup-buildx-action', pinned: true },
    { step: 'ci.yml e2e docker/setup-buildx-action', pinned: true },
    { step: 'release.yml release docker/setup-buildx-action', pinned: true },
  ]);
});

/** Every line of every file under .github that holds the text, as git grep -n prints it. */
function linesUnderGithub(text: string, at = '.github'): string[] {
  return readdirSync(at, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(at, entry.name);
      if (entry.isDirectory()) return linesUnderGithub(text, path);
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, index) => (line.includes(text) ? [`${path}:${index + 1}: ${line.trim()}`] : []));
    });
}

// The ticket's own sweeps: git grep -n over .github for setup-buildx-action and driver-opts print as many lines, one
// per step, and for buildx-stable, the tag the builder image had, print nothing.
it('as many lines under .github name driver-opts as name setup-buildx-action, and none names buildx-stable', () => {
  expect([linesUnderGithub('setup-buildx-action').length, linesUnderGithub('driver-opts').length, linesUnderGithub('buildx-stable')]).toStrictEqual([3, 3, []]);
});

const setsUpQemu = (step: Step) => step.uses?.startsWith('docker/setup-qemu-action@') ?? false;
const mountsBinfmtMisc = (step: Step) => step.run?.includes('mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc') ?? false;

// Since Linux 6.7 the kernel drops every emulator registered in binfmt_misc when the last binfmt_misc mount goes away.
// setup-qemu registers from a container that mounts binfmt_misc itself and unmounts it when it ends, so on a host with
// no binfmt_misc mounted the emulator is gone before the next step. Each such job mounts it on the host first.
it('every job with a setup-qemu step mounts binfmt_misc on the host before it', () => {
  const withQemu = workflows.flatMap(jobs).filter(({ steps: list }) => list.some(setsUpQemu));
  expect(
    withQemu.map(({ job, steps: list }) => {
      const mount = list.findIndex(mountsBinfmtMisc);
      return { job, mountsFirst: mount >= 0 && mount < list.findIndex(setsUpQemu) };
    }),
  ).toStrictEqual([{ job: 'ci.yml package', mountsFirst: true }]);
});
