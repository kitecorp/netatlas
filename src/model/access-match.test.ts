import { describe, expect, it } from 'vitest';
import { type Granted, roleGrants } from './access-match';
import { nonResourceRule, role, type RuleInput } from './fixtures/rbac';
import type { MatchRule } from './krane-rules';

// How a role is matched against the match rules of a risky-role rule, on match rules made up for each case. The rows
// on Krane's own rules read its file, which only a server test may do: src/server/krane-risky-roles.test.ts.

const GRANTED: Granted = { resourceNames: [] };

const resources = (apiGroups: readonly string[], names: readonly string[], verbs: readonly string[]): MatchRule => ({
  apiGroups,
  resources: names,
  verbs,
  nonResourceURLs: [],
});

const urls = (nonResourceURLs: readonly string[], verbs: readonly string[]): MatchRule => ({ apiGroups: [], resources: [], verbs, nonResourceURLs });

const HEALTHZ = [urls(['/healthz'], ['get'])];

describe('a role against the match rules of a risky-role rule', () => {
  it.each<[string, readonly RuleInput[], readonly MatchRule[], Granted | null]>([
    ['a match rule that names no API group is granted by a rule of any group', [[['example.com'], ['secrets'], ['get']]], [resources([], ['secrets'], ['get'])], GRANTED],
    // A role's rule names one group per resource, so the match rule's groups are alternatives.
    ['one of the API groups a match rule names is enough', [[['extensions'], ['deployments'], ['create']]], [resources(['apps', 'extensions'], ['deployments'], ['create'])], GRANTED],
    ['every resource the match rule names must be granted', [[[''], ['pods'], ['get']]], [resources([''], ['pods', 'services'], ['get'])], null],
    ['every resource it names, granted, is enough', [[[''], ['pods', 'services'], ['get']]], [resources([''], ['pods', 'services'], ['get'])], GRANTED],
    // Kubernetes grants a request when one rule allows all of it: a verb from one rule and a resource from another grant nothing.
    ['a verb on one resource and the resource with another verb are not the pair', [[[''], ['secrets'], ['list']], [[''], ['pods'], ['get']]], [resources([''], ['secrets'], ['get'])], null],
    ['a rule on the exec of every resource does not grant the pods themselves', [[[''], ['*/exec'], ['get']]], [resources([''], ['pods'], ['get'])], null],
    // Kubernetes reads a star only in front of a subresource: pods/* is the name of no resource it grants.
    ['a rule on pods/* does not grant pods/exec', [[[''], ['pods/*'], ['create']]], [resources([''], ['pods/exec'], ['create'])], null],
    ['a match rule with no verb asks for nothing, and the others still must hold', [[[''], ['pods'], ['get']]], [resources([''], ['secrets'], []), resources([''], ['pods'], ['get'])], GRANTED],
    ['a role with no rules grants nothing', [], [resources([''], ['pods'], ['get'])], null],
    ['a rule of URLs that are not resources grants no resource', [nonResourceRule(['*'], ['*'])], [resources([''], ['secrets'], ['get'])], null],
  ])('%s', (_name, rules, matchRules, expected) => {
    expect(roleGrants(role('shop', 'under-test', rules), matchRules)).toStrictEqual(expected);
  });
});

describe('a role against a match rule of URLs that are not resources', () => {
  it.each<[string, readonly RuleInput[], Granted | null]>([
    ['the same URL grants it', [nonResourceRule(['/healthz'], ['get'])], GRANTED],
    ['a URL ending in a star grants every URL it begins', [nonResourceRule(['/heal*'], ['get'])], GRANTED],
    ['a star grants every URL', [nonResourceRule(['*'], ['get'])], GRANTED],
    ['every verb grants it', [nonResourceRule(['/healthz'], ['*'])], GRANTED],
    ['another verb does not', [nonResourceRule(['/healthz'], ['post'])], null],
    ['a star after another beginning does not', [nonResourceRule(['/ready*'], ['get'])], null],
    ['the beginning of the URL without a star does not', [nonResourceRule(['/heal'], ['get'])], null],
    ['a rule of every resource and every verb does not', [[[''], ['*'], ['*']]], null],
  ])('%s', (_name, rules, expected) => {
    expect(roleGrants(role('shop', 'under-test', rules), HEALTHZ)).toStrictEqual(expected);
  });
});

// Resource names do not narrow a match, as in Krane; they are given so the page can say which names a role grants.
describe('the resource names a match is narrowed to', () => {
  it('are every name of the granting rule, sorted', () => {
    expect(roleGrants(role('shop', 'under-test', [[[''], ['secrets'], ['get'], ['zeta', 'alpha']]]), [resources([''], ['secrets'], ['get'])])).toStrictEqual({
      resourceNames: ['alpha', 'zeta'],
    });
  });

  it('are none when another rule grants the same without names', () => {
    const rules: readonly RuleInput[] = [[[''], ['secrets'], ['get'], ['db-password']], [[''], ['secrets'], ['get']]];

    expect(roleGrants(role('shop', 'under-test', rules), [resources([''], ['secrets'], ['get'])])).toStrictEqual(GRANTED);
  });
});
