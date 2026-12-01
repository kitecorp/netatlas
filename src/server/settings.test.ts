import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SETTINGS } from './session.fixture';
import { loadSettings, parseSettings } from './settings';
import { unmountedFile } from './sources/fake-prometheus.fixture';

// The chart writes absolute paths; a relative one, as in a settings file kept beside the repository's tests, is read
// against the settings file's folder, as the registry's are.
it.each<[string, object, object]>([
  ['the paths the chart writes as they are', SETTINGS, SETTINGS],
  [
    'relative paths against the folder of the file',
    { ...SETTINGS, passwordFile: 'login/password', addedDir: 'added' },
    { ...SETTINGS, passwordFile: '/etc/netatlas/login/password', addedDir: '/etc/netatlas/added' },
  ],
])('parseSettings keeps %s', (_name, written, expected) => {
  expect(parseSettings(JSON.stringify(written), '/etc/netatlas')).toStrictEqual(expected);
});

it('a settings file that is not JSON stops the server with a reason naming the file', () => {
  const file = unmountedFile('settings.json');
  writeFileSync(file, '{');
  expect(() => loadSettings(file)).toThrow(new Error(`netatlas cannot read its settings (${file}): it is not JSON.`));
});
