import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/release-github.sh', import.meta.url));

/** The folders repositoryWith made, removed once the file's rows are done. */
const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

/**
 * A folder laid out as the repository, holding a copy of the script and a Chart.yaml of its own, so the rows read the
 * changes this file writes and not the ones of the release being made. The script runs from the folder, as the release
 * job runs it from the repository's root. The changes block holds `changes`, one line each, from line 9 of the file, and
 * sits between two other Artifact Hub annotations, each a list too. The folder is under the temporary folder's real
 * path, so the path the script names in a message is the one returned here.
 */
function repositoryWith(changes: readonly string[]): string {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'netatlas-release-github-'));
  made.push(folder);
  mkdirSync(join(folder, 'scripts'));
  mkdirSync(join(folder, 'charts', 'netatlas'), { recursive: true });
  copyFileSync(script, join(folder, 'scripts', 'release-github.sh'));
  writeFileSync(
    join(folder, 'charts', 'netatlas', 'Chart.yaml'),
    [
      'apiVersion: v2',
      'name: netatlas',
      'version: 1.2.3',
      'annotations:',
      '  artifacthub.io/links: |',
      '    - name: source',
      '      url: https://example.com/source',
      '  artifacthub.io/changes: |',
      ...changes.map((change) => `    ${change}`),
      '  artifacthub.io/recommendations: |',
      '    - url: https://example.com/recommended',
      '',
    ].join('\n'),
  );
  return folder;
}

/** Two changes in double quotes, as YAML needs for a change that holds ': ', which it reads as a mapping unless quoted. */
const repository = repositoryWith(['- "The first change"', '- "The second change: with a colon"']);

interface Answer {
  status: number;
  body: string;
}

/**
 * What the script asked of the API: each request's method and path, its token and content type, and its body, read as
 * JSON when it is JSON, so a row holds what was sent and not the order jq wrote its keys in.
 */
interface Asked {
  request: string;
  authorization: string | undefined;
  type: string | undefined;
  body: unknown;
}

function bodyOf(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Runs the script for v1.2.3, from the folder `from`, against an API on this machine that answers the tag lookup with
 * `lookup` and the creation of the release with `creation`. The script runs as a child that is waited for without
 * blocking, so the API, in this process, can answer it. With `gone`, the API stops listening before that request, so
 * curl finds nothing to connect to: before the lookup, or once it has answered the lookup, before the creation.
 */
async function release(lookup: Answer, creation: Answer, gone?: 'lookup' | 'creation', from = repository) {
  const asked: Asked[] = [];
  const api = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      asked.push({ request: `${request.method} ${request.url}`, authorization: request.headers.authorization, type: request.headers['content-type'], body: bodyOf(body) });
      const answer = request.method === 'GET' ? lookup : creation;
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(answer.body);
      if (gone === 'creation') api.close();
    });
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const { port } = api.address() as AddressInfo;
  if (gone === 'lookup') api.close();
  const env = { ...process.env, GH_TOKEN: 't0ken', GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_REPOSITORY: 'owner/repo' };
  try {
    const { stdout, stderr } = await promisify(execFile)('bash', ['scripts/release-github.sh', 'v1.2.3'], { env, cwd: from });
    return { status: 0, stdout: stdout.trim(), stderr: stderr.trim(), asked };
  } catch (failed) {
    const { code, stdout, stderr } = failed as { code: number; stdout: string; stderr: string };
    return { status: code, stdout: stdout.trim(), stderr: stderr.trim(), asked };
  } finally {
    if (api.listening) api.close();
  }
}

const TAG_FOUND: Answer = { status: 200, body: '{"ref":"refs/tags/v1.2.3"}' };
const LOOKUP = { request: 'GET /repos/owner/repo/git/ref/tags/v1.2.3', authorization: 'Bearer t0ken', type: undefined, body: '' };
/**
 * The creation: the tag, the notes GitHub writes from the merged pull requests, and above them the chart's
 * artifacthub.io/changes, one list item each, as Artifact Hub shows them for the version.
 */
const CREATION = {
  request: 'POST /repos/owner/repo/releases',
  authorization: 'Bearer t0ken',
  type: 'application/json',
  body: { tag_name: 'v1.2.3', generate_release_notes: true, body: '- The first change\n- The second change: with a colon' },
};

/** The repository's own root, where the release job runs the script on the chart it publishes. */
const root = fileURLToPath(new URL('../../', import.meta.url));

// The rows above read a chart of this file's own; this one reads the repository's charts/netatlas/Chart.yaml, the one
// a release publishes, so a change written there in a form the script cannot read fails here, before the release job
// publishes the image and the chart and only then runs the script. Its lines are this release's: the next release writes
// its own here as it writes them in Chart.yaml.
it("sends the repository's own chart changes as the release's notes", async () => {
  expect(await release(TAG_FOUND, { status: 201, body: '{"html_url":"https://github.com/owner/repo/releases/tag/v1.2.3"}' }, undefined, root)).toStrictEqual({
    status: 0,
    stdout: 'Created the release https://github.com/owner/repo/releases/tag/v1.2.3',
    stderr: '',
    asked: [
      LOOKUP,
      {
        ...CREATION,
        body: {
          tag_name: 'v1.2.3',
          generate_release_notes: true,
          body: [
            "- netatlas's image holds no package manager and none of the libraries only it needed",
            "- Artifact Hub's security report covers netatlas's image; Kubescape's images, installed only with kubescape-operator.enabled=true, are listed and not scanned",
            '- Both READMEs open with three steps and show one install command for each mode',
          ].join('\n'),
        },
      },
    ],
  });
});

it("creates the release for a tag GitHub has, with the chart's changes and the notes GitHub writes", async () => {
  expect(await release(TAG_FOUND, { status: 201, body: '{"html_url":"https://github.com/owner/repo/releases/tag/v1.2.3"}' })).toStrictEqual({
    status: 0,
    stdout: 'Created the release https://github.com/owner/repo/releases/tag/v1.2.3',
    stderr: '',
    asked: [LOOKUP, CREATION],
  });
});

// The API would create a missing tag from the default branch, so a tag GitHub does not have stops the release.
it('makes no release for a tag GitHub does not have', async () => {
  expect(await release({ status: 404, body: '{"message":"Not Found"}' }, { status: 500, body: '{}' })).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: '::error::v1.2.3 is not a tag on GitHub, so no release is made for it',
    asked: [LOOKUP],
  });
});

// Any other answer to the lookup leaves the question open, and the script stops rather than guess.
it('makes no release when the lookup fails', async () => {
  expect(await release({ status: 503, body: '{"message":"Service Unavailable"}' }, { status: 500, body: '{}' })).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: '::error::cannot tell whether v1.2.3 is a tag on GitHub: GitHub answered 503',
    asked: [LOOKUP],
  });
});

it("names GitHub's reason when it does not create the release", async () => {
  expect(await release(TAG_FOUND, { status: 422, body: '{"message":"Validation Failed"}' })).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: '::error::GitHub did not create the release for v1.2.3: GitHub answered 422, Validation Failed',
    asked: [LOOKUP, CREATION],
  });
});

// curl exits 7 when nothing answers the connection. Each call names what it was for and curl's exit status, so a log
// tells a GitHub that did not answer from one that refused.
it('makes no release when curl cannot reach GitHub for the lookup', async () => {
  expect(await release(TAG_FOUND, { status: 500, body: '{}' }, 'lookup')).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: '::error::cannot tell whether v1.2.3 is a tag on GitHub: curl could not reach GitHub (exit status 7)',
    asked: [],
  });
});

it('says so when curl cannot reach GitHub to create the release', async () => {
  expect(await release(TAG_FOUND, { status: 201, body: '{}' }, 'creation')).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: '::error::GitHub did not create the release for v1.2.3: curl could not reach GitHub (exit status 7)',
    asked: [LOOKUP],
  });
});

// The changes are the release's notes, and a change left out of them is a change a person never reads, so a change the
// script cannot read, or a list with none, stops it before it asks GitHub anything: no lookup, and no release created.
it.each<[string, readonly string[], (chart: string) => string]>([
  [
    'a change not written in double quotes',
    ['- "The first change"', '- The second change'],
    (chart) => `::error::cannot read the change on line 10 of ${chart}: write each change of artifacthub.io/changes as - "<change>"`,
  ],
  ['no change at all', [], (chart) => `::error::${chart} lists no change in artifacthub.io/changes, so the release would say nothing of this version`],
])('makes no release when the chart lists %s', async (_name, changes, message) => {
  const from = repositoryWith(changes);
  expect(await release(TAG_FOUND, { status: 201, body: '{}' }, undefined, from)).toStrictEqual({
    status: 1,
    stdout: '',
    stderr: message(join(from, 'charts', 'netatlas', 'Chart.yaml')),
    asked: [],
  });
});
