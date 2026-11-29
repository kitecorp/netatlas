import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/node-security-release.sh', import.meta.url));
const DIGEST = `sha256:${'0'.repeat(64)}`;

/** A Dockerfile whose two stages name the node image as the repository's does, by version and digest. */
const dockerfile = (build: string, runtime: string) =>
  [
    `FROM --platform=$BUILDPLATFORM node:${build}-alpine@${DIGEST} AS build`,
    'RUN npm ci',
    `FROM node:${runtime}-alpine@${DIGEST} AS node`,
    'FROM scratch',
    'COPY --from=node / /',
    '',
  ].join('\n');

/** One entry of nodejs.org's list of releases, with the two fields the check reads. */
const release = (version: string, security: boolean) => ({ version: `v${version}`, date: '2026-11-10', security, lts: false });

/** nodejs.org's answer as a `curl` on PATH gives it: the body, curl's own error text and its exit status. */
interface Answer {
  body: string;
  error?: string;
  status?: number;
}

const index = (...releases: ReturnType<typeof release>[]): Answer => ({ body: JSON.stringify(releases) });

/** Runs a copy of the check in a folder laid out as the repository is, with the Dockerfile and the answer given. */
function check(file: string, answer: Answer) {
  const root = mkdtempSync(join(tmpdir(), 'netatlas-node-'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'bin'));
  copyFileSync(script, join(root, 'scripts', 'node-security-release.sh'));
  writeFileSync(join(root, 'Dockerfile'), file);
  writeFileSync(
    join(root, 'bin', 'curl'),
    `#!/usr/bin/env bash\nprintf '%s' ${JSON.stringify(answer.body)}\nprintf '%s' ${JSON.stringify(answer.error ?? '')} >&2\nexit ${answer.status ?? 0}\n`,
  );
  chmodSync(join(root, 'bin', 'curl'), 0o755);
  const run = spawnSync('bash', [join(root, 'scripts', 'node-security-release.sh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}` },
  });
  return [run.status, run.stdout.trim(), run.stderr.split('\n').filter((line) => line !== '')];
}

const PASSES = "Node.js 26.13.1, the version of the Dockerfile's node image, has no newer security release in the 26 line";

// The image scan cannot read node's version, so a security release of node is found here: the check fails when
// nodejs.org lists a newer release of the image's major line with "security": true, and fails closed when it cannot tell.
it.each<[string, string, Answer, unknown[]]>([
  ['no release is newer', dockerfile('26.13.1', '26.13.1'), index(release('26.13.1', true), release('26.13.0', false), release('26.12.1', true)), [0, PASSES, []]],
  ['a newer release is not a security release', dockerfile('26.13.1', '26.13.1'), index(release('26.14.0', false), release('26.13.1', true)), [0, PASSES, []]],
  ['a newer security release is of another major line', dockerfile('26.13.1', '26.13.1'), index(release('27.0.1', true), release('26.13.1', true)), [0, PASSES, []]],
  // 26.9.3 sorts after 26.13.1 as text, so a check that compared text would fail here.
  ['an older security release whose minor has fewer digits', dockerfile('26.13.1', '26.13.1'), index(release('26.13.1', false), release('26.9.3', true)), [0, PASSES, []]],
  [
    'newer security releases of the same line, the newest named',
    dockerfile('26.13.1', '26.13.1'),
    index(release('26.14.1', true), release('26.14.0', false), release('26.13.2', true), release('26.13.1', true)),
    [1, '', ["::error::Node.js 26.14.1 is a security release newer than 26.13.1, the version of the Dockerfile's node image: move both node image references to 26.14.1 or later"]],
  ],
  [
    'the two stages name different versions',
    dockerfile('26.13.1', '26.12.1'),
    index(release('26.13.1', true)),
    [1, '', ["::error::the Dockerfile's node image references name different versions: 26.12.1 26.13.1"]],
  ],
  ['the Dockerfile names no node image', 'FROM scratch\n', index(release('26.13.1', true)), [1, '', ['::error::the Dockerfile names no node:<version>-alpine image']]],
  [
    'nodejs.org does not answer',
    dockerfile('26.13.1', '26.13.1'),
    { body: '', error: 'curl: (22) The requested URL returned error: 503', status: 22 },
    [1, '', ['::error::cannot read https://nodejs.org/dist/index.json: curl: (22) The requested URL returned error: 503']],
  ],
  [
    'nodejs.org answers with something other than a list of releases',
    dockerfile('26.13.1', '26.13.1'),
    { body: '<html>maintenance</html>' },
    [1, '', ['::error::https://nodejs.org/dist/index.json did not answer with a list of releases']],
  ],
])('%s', (_name, file, answer, expected) => {
  expect(check(file, answer)).toStrictEqual(expected);
});
