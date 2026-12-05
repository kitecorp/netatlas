import { describe, expect, test } from 'vitest';
import { ownContextSentence, removalCommands, setUpAgainLink, setUpAgainPath, shownLine } from './add-cluster';

describe('removalCommands', () => {
  // What a removal shows: netatlas forgets the cluster, and what it made there stays until someone with admin there runs
  // these. They delete only what carries the setup's label, and the namespace last: the account, the Role and RoleBinding
  // that let it renew its own token, and the token Secret an earlier release's setup made; then the Role and RoleBinding
  // that let it read the node agent's log, in Kubescape's namespace. netatlas's name for a cluster is not the person's
  // kubectl context for it, so the commands hold the placeholder the docs and the chart's notes write in the same
  // commands, and ownContextSentence says above them what goes in its place.
  test('are five lines, with the placeholder <cluster> for the context, the log Role in kubescape second', () => {
    expect(removalCommands('kubescape')).toStrictEqual([
      'kubectl --context <cluster> -n netatlas-access delete serviceaccount,role,rolebinding,secret -l app.kubernetes.io/managed-by=netatlas-setup',
      'kubectl --context <cluster> -n kubescape delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup',
      'kubectl --context <cluster> delete clusterrolebinding,clusterrole -l app.kubernetes.io/managed-by=netatlas-setup',
      '# Last, and only when no Helm release is left there (helm --kube-context <cluster> -n netatlas-access list prints none):',
      'kubectl --context <cluster> delete namespace -l app.kubernetes.io/managed-by=netatlas-setup',
    ]);
  });

  // Kubescape's namespace is the one the chart names (kubescape-operator.ksNamespace), so a renamed one is where the log
  // Role was made.
  test("names Kubescape's namespace as given", () => {
    expect(removalCommands('security')[1]).toBe('kubectl --context <cluster> -n security delete role,rolebinding -l app.kubernetes.io/managed-by=netatlas-setup');
  });
});

describe('ownContextSentence', () => {
  // Said before every command that names a context for a cluster added on the page: the removal's, between its
  // sentence and its commands, and the viewer note's (src/server/added.ts), before its advice.
  test("names the cluster as netatlas names it, and the placeholder the person's own context takes the place of", () => {
    expect(ownContextSentence('atlas-b-added')).toBe('Use your own kubectl context for atlas-b-added in place of <cluster>.');
  });
});

describe('setUpAgainPath', () => {
  // "Set it up again" is the form to add a cluster with the name filled in.
  test('opens the form with the name filled in', () => {
    expect(setUpAgainPath('atlas-b-added')).toBe('/clusters/add?name=atlas-b-added');
  });
});

describe('setUpAgainLink', () => {
  // The overview's button and the Alerts page's refused state lead to the same form with the same words.
  test('gives the words, the form with the name filled in, and a spoken label that names the cluster', () => {
    expect(setUpAgainLink('atlas-b')).toStrictEqual({ text: 'Set it up again', href: '/clusters/add?name=atlas-b', label: 'Set it up again: atlas-b' });
  });
});

describe('shownLine', () => {
  // The setup streams three kinds of line, each one JSON object: a step, with the HTTP status or a reason netatlas
  // wrote in its place; a note, which stops nothing and shows between the steps where it came; and the last line, the
  // result, which says whether the cluster was set up.
  test.each<[string, string, ReturnType<typeof shownLine>]>([
    [
      'a step with its status',
      '{"step":"create ClusterRole netatlas-writer","status":201}',
      { text: 'create ClusterRole netatlas-writer: 201', result: null },
    ],
    [
      'a step with a reason in place of a status',
      '{"step":"get Secret netatlas-token in netatlas-access","reason":"the API server\'s answer was larger than netatlas reads"}',
      { text: "get Secret netatlas-token in netatlas-access: the API server's answer was larger than netatlas reads", result: null },
    ],
    ['a note as its text', '{"note":"upgrade the access release in atlas-b-added"}', { text: 'upgrade the access release in atlas-b-added', result: null }],
    ['the result of a setup that set the cluster up', '{"result":"set up"}', { text: 'set up', result: 'set up' }],
    [
      'the result of a setup that failed, with its reason',
      '{"result":"setup failed: the pasted kubeconfig may not get Namespace kube-system in atlas-b-none. Paste one with cluster-admin, or the rights docs/clusters.md lists."}',
      {
        text: 'setup failed: the pasted kubeconfig may not get Namespace kube-system in atlas-b-none. Paste one with cluster-admin, or the rights docs/clusters.md lists.',
        result: 'failed',
      },
    ],
  ])('shows %s', (_name, line, expected) => {
    expect(shownLine(line)).toStrictEqual(expected);
  });
});
