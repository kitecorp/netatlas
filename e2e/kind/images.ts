import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

// Playwright loads this file as CommonJS, so __dirname is this folder.
const ROOT = join(__dirname, '../..');

/** BUSYBOX_IMAGE, read from scripts/e2e/images.sh, the one place it is written. */
export const busyboxImage = (): string =>
  execFileSync('bash', ['-c', 'source scripts/e2e/images.sh && printf %s "$BUSYBOX_IMAGE"'], { cwd: ROOT, encoding: 'utf8' });
