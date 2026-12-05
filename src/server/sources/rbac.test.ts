import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { WATCHED } from './direct';
import { EXPECTED, grants, LOG_GRANTS, READER_GRANTS, WRITES } from './reader-kinds.fixture';

/** A file read from the repository root. */
const repoFile = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

it('the reader role grants read on exactly the kinds netatlas reads', () => expect(grants(parse(repoFile('charts/netatlas/files/reader-rules.yaml')))).toEqual(READER_GRANTS));

// The writer rules sit beside the reader rules and grant only what Apply writes. netatlas's one rule on Secrets is the
// chart's Role, never these files, since the setup also grants them in an added cluster with no access release.
it('the writer role grants create and update on NetworkPolicies, and nothing on Secrets', () =>
  expect(grants(parse(repoFile('charts/netatlas/files/writer-rules.yaml')))).toStrictEqual(WRITES));

// A Role in Kubescape's namespace grants these rules, so netatlas reads the node agent's log there and no other log.
it('the log Role grants get on pods/log and nothing else', () => expect(grants(parse(repoFile('charts/netatlas/files/log-rules.yaml')))).toStrictEqual(LOG_GRANTS));

it('the direct source watches exactly those kinds', () => expect(WATCHED.map((w) => `${w.group}/${w.resource}`)).toEqual(EXPECTED));
