// node scripts/e2e/test-password.mjs <file>
// Makes the password a test run signs in with, so none is written in the repository: install.sh gives it to the chart
// with --set-file, the standalone server reads it through e2e/fixtures/settings.json, and the sign-in setup project
// types it. The file is made only when it is missing and kept otherwise, so a server already running keeps signing in
// with the password it read. It is git-ignored, readable by its owner alone, and this script prints nothing of it.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/e2e/test-password.mjs <file>');
  process.exit(2);
}

mkdirSync(dirname(file), { recursive: true });
try {
  // 18 random bytes as base64url are 24 characters, as the password netatlas makes for itself; the server needs 15 or
  // more. "wx" makes the file only when it is missing, in one step, so two runs at once never write two passwords.
  writeFileSync(file, randomBytes(18).toString('base64url'), { mode: 0o600, flag: 'wx' });
} catch (err) {
  if (err?.code !== 'EEXIST') throw err;
}
