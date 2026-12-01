import { expect, test as setup } from '@playwright/test';
import { signIn, signInFile } from './sign-in';

// The password is typed here, so nothing of this test is recorded: a trace keeps each action's values and the page's
// snapshots, and a screenshot or video could catch the field.
setup.use({ trace: 'off', screenshot: 'off', video: 'off' });

setup('signs in through the page and saves the session for the other projects', async ({ page }) => {
  await signIn(page, signInFile('passwordFile'));
  await expect(page.getByRole('heading', { name: 'Overview', level: 1, exact: true })).toBeVisible();
  await page.context().storageState({ path: signInFile('sessionFile') });
});
