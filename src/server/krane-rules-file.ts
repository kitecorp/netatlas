// Krane's carried file, read apart from the settings: the settings resolve their custom rules against it, and the
// rules every page reads (krane-rules.ts) are merged from both, so neither module imports the other.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRuleFile, resolveRules, type RuleFile } from '@/model/krane-rules';
import { codeOf } from '@/model/status';
import { messageOf } from './message-of';

/**
 * The carried file's path: the server reads it at run time and nothing imports it, so next.config.ts names it for the
 * standalone build to copy, under the folder the standalone server makes its working folder. In `next dev` and in
 * Vitest the working folder is the repository's root, where the file is.
 */
export const kraneRulesFile = (): string => join(/* turbopackIgnore: true */ process.cwd(), 'third-party', 'krane', 'rules.yaml');

/** The sentence that stops the start when Krane's file cannot be read, which the settings pass on as it is. */
export class KraneRulesError extends Error {}

function refused(path: string, reason: string): never {
  throw new KraneRulesError(`netatlas cannot read Krane's rules (${path}): ${reason}.`);
}

/** Krane's file, read and checked: each of its rules must resolve, so a file netatlas cannot read stops the start. */
function readKraneRules(path: string): RuleFile {
  let source: string;
  try {
    source = readFileSync(/* turbopackIgnore: true */ path, 'utf8');
  } catch (err) {
    return refused(path, codeOf(err) === 'ENOENT' ? 'there is no such file' : messageOf(err));
  }
  const file = parseRuleFile(source);
  if ('error' in file) return refused(path, `it ${file.error}`);
  const checked = resolveRules(file, null);
  if ('error' in checked) return refused(path, checked.error);
  return file;
}

let carried: RuleFile | undefined;

/**
 * Krane's rule file at `path`, else the carried file, which is read once, at its first use: the settings resolve their
 * custom rules against it, and every page's rules come from it.
 */
export function loadKraneRules(path?: string): RuleFile {
  if (path !== undefined) return readKraneRules(path);
  return (carried ??= readKraneRules(kraneRulesFile()));
}
