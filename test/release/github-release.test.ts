import { execFile } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/release-github.sh', import.meta.url));

interface Answer {
  status: number;
  body: string;
}

/** What the script asked of the API: each request's method and path, its token and content type, and its body. */
interface Asked {
  request: string;
  authorization: string | undefined;
  type: string | undefined;
  body: string;
}

/**
 * Runs the script for v1.2.3 against an API on this machine that answers the tag lookup with `lookup` and the creation
 * of the release with `creation`. The script runs as a child that is waited for without blocking, so the API, in this
 * process, can answer it. With `gone`, the API stops listening before that request, so curl finds nothing to connect
 * to: before the lookup, or once it has answered the lookup, before the creation.
 */
async function release(lookup: Answer, creation: Answer, gone?: 'lookup' | 'creation') {
  const asked: Asked[] = [];
  const api = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      asked.push({ request: `${request.method} ${request.url}`, authorization: request.headers.authorization, type: request.headers['content-type'], body });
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
    const { stdout, stderr } = await promisify(execFile)('bash', [script, 'v1.2.3'], { env });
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

it('creates the release for a tag GitHub has, with the notes GitHub writes', async () => {
  expect(await release(TAG_FOUND, { status: 201, body: '{"html_url":"https://github.com/owner/repo/releases/tag/v1.2.3"}' })).toStrictEqual({
    status: 0,
    stdout: 'Created the release https://github.com/owner/repo/releases/tag/v1.2.3',
    stderr: '',
    asked: [
      LOOKUP,
      { request: 'POST /repos/owner/repo/releases', authorization: 'Bearer t0ken', type: 'application/json', body: '{"tag_name":"v1.2.3","generate_release_notes":true}' },
    ],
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
    asked: [
      LOOKUP,
      { request: 'POST /repos/owner/repo/releases', authorization: 'Bearer t0ken', type: 'application/json', body: '{"tag_name":"v1.2.3","generate_release_notes":true}' },
    ],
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
