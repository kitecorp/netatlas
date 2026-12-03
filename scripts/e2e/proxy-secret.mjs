// node scripts/e2e/proxy-secret.mjs <namespace> <name> <user>=<password file>...
// The Secret that oauth2-proxy of the proxy journey's release reads (login.proxy.existingSecret), written to stdout as
// one manifest for scripts/e2e/proxy.sh to pipe into kubectl apply, and nothing else, so no secret reaches a log. It
// holds the three keys the chart hands oauth2-proxy (client-id, client-secret, cookie-secret) and htpasswd, the file
// login.proxy.args points oauth2-proxy at, with one line per person given. The provider these keys are for is never
// used: the journey signs in through the htpasswd form. The passwords stay in their files, which
// scripts/e2e/test-password.mjs made; only their hashes are written.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [namespace, name, ...people] = process.argv.slice(2);
if (!namespace || !name || people.length === 0 || people.some((person) => person.indexOf('=') < 1)) {
  console.error('usage: node scripts/e2e/proxy-secret.mjs <namespace> <name> <user>=<password file>...');
  process.exit(2);
}

// {SHA} and the base64 of the password's SHA-1, a form oauth2-proxy's htpasswd reader takes and node:crypto makes, so
// no htpasswd tool is installed. SHA-1 will do only because each password is random, made for one run and used nowhere
// else. test-password.mjs writes a password with no line end, so the file's text is the password the journey types.
const htpasswd = people
  .map((person) => {
    const at = person.indexOf('=');
    const password = readFileSync(person.slice(at + 1), 'utf8');
    return `${person.slice(0, at)}:{SHA}${createHash('sha1').update(password).digest('base64')}\n`;
  })
  .join('');

const base64 = (text) => Buffer.from(text).toString('base64');

const secret = {
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'Opaque',
  metadata: { name, namespace },
  data: {
    'client-id': base64('netatlas-e2e'),
    'client-secret': base64(randomBytes(32).toString('base64url')),
    // 32 random bytes as base64url, which oauth2-proxy reads back as the 32 bytes of its cookie cipher. It decodes no
    // other base64 form: with a + or a / in it, it would take the 44 characters as they are, and refuse to start.
    'cookie-secret': base64(randomBytes(32).toString('base64url')),
    htpasswd: base64(htpasswd),
  },
};

// JSON is YAML, which kubectl apply reads.
process.stdout.write(`${JSON.stringify(secret)}\n`);
