import { readFileSync } from 'node:fs';
import { test, type Page } from '@playwright/test';
import { passwordText } from '../src/server/secret-file';
import { fillSecret } from './kind/secret';

/**
 * The battery's password, which scripts/e2e/test-password.mjs made for this machine; never a value written in the
 * repository. Read with the server's own rule for its password file (passwordText, as src/server/session-deps.ts reads
 * it), so the password typed is the one the server compares.
 */
export function readTestPassword(file: string): string {
  return passwordText(readFileSync(file, 'utf8'));
}

/**
 * A file the config's sign-in project names in its metadata: `passwordFile`, the battery's password, or `sessionFile`,
 * where the setup saves the session. Read from that project by name, so journey 26, which runs in another project,
 * reads the same file.
 */
export function signInFile(key: 'passwordFile' | 'sessionFile'): string {
  const file: unknown = test.info().config.projects.find((p) => p.name === 'sign-in')?.metadata[key];
  if (typeof file !== 'string') throw new Error(`this Playwright config's sign-in project names no metadata.${key}`);
  return file;
}

/**
 * Signs in through the page as admin with the password in `passwordFile`. The password goes in through fillSecret, so
 * no step title holds it; a test that calls this turns trace, screenshot and video off.
 */
export async function signIn(page: Page, passwordFile: string): Promise<void> {
  // Read first, so a battery that made no password fails here, naming the file, before any page is opened.
  const password = readTestPassword(passwordFile);
  await page.goto('/sign-in');
  await page.getByLabel('Username', { exact: true }).fill('admin');
  await fillSecret(page.getByLabel('Password', { exact: true }), password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
