import { describe, expect, it } from 'vitest';
import clientSuggested from '@/model/fixtures/kubescape/generatednetworkpolicies.traffic.deployment-client.json';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { heldOf, isOpen, specOf } from './draft';
import { CART_ALLOW } from './fixtures';
import { applyBody, createBody, createdHref, createLines, nameHint, noAnswerText, reduce, reviewOf, saveState, staleNote, startCreate, startSession, type Session, type SessionAction } from './session';

const run = (s: Session, ...actions: SessionAction[]) => actions.reduce(reduce, s);

/** Kubescape's suggestion for traffic / client as suggestionOf gives it (suggestion.test.ts): its policy under the name Kubescape gives it, with no label. */
const DEPLOYMENT_CLIENT: NetworkPolicyObject = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'deployment-client', namespace: 'traffic' },
  spec: clientSuggested.spec.spec as NetworkPolicySpec,
};

/** The answer to a create of Kubescape's policy under `name`, as the editor dispatches it with what it sent. */
const createdAs = (name: string): SessionAction => ({ type: 'created', name, spec: clientSuggested.spec.spec as NetworkPolicySpec });

const RECOMMENDER = { group: 'namespace', kind: 'labels', pod: 'app=recommender', ports: '8080' } as const;
const KUBE_DNS = {
  to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } }, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }],
  ports: [
    { port: 53, protocol: 'UDP' },
    { port: 53, protocol: 'TCP' },
  ],
};
const TO_API = { to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'payments' } }, podSelector: { matchLabels: { app: 'api' } } }], ports: [{ port: 8443, protocol: 'TCP' }] };

/** cart-allow with the recommender rule added in, as the editor writes it. */
const WITH_RECOMMENDER = {
  podSelector: { matchLabels: { app: 'cart' } },
  policyTypes: ['Ingress', 'Egress'],
  ingress: [
    { from: [{ podSelector: { matchLabels: { app: 'frontend' } } }], ports: [{ port: 8080, protocol: 'TCP' }] },
    { from: [{ podSelector: { matchLabels: { app: 'recommender' } } }], ports: [{ port: 8080, protocol: 'TCP' }] },
  ],
  egress: [TO_API, KUBE_DNS],
};

const reviewing = () => run(startSession(CART_ALLOW), { type: 'add', side: 'in', input: RECOMMENDER }, { type: 'review' }, { type: 'token-panel', open: true }, { type: 'token', token: 'secret-token' });

it("starts on the cluster's version, editing, with nothing open", () => {
  const s = startSession(CART_ALLOW);
  expect({ ...s, draft: reviewOf(s.draft).changes }).toStrictEqual({
    draft: 'No changes. This is what the cluster has now.',
    phase: 'editing',
    menu: null,
    form: null,
    tokenOpen: false,
    token: '',
    message: null,
    latest: null,
    replaced: null,
    mode: 'edit',
    name: 'cart-allow',
    created: false,
  });
});

it("shows the cluster's new version after Apply, with no changes left", () => {
  const applied: NetworkPolicyObject = { ...CART_ALLOW, metadata: { ...CART_ALLOW.metadata, resourceVersion: '48250' }, spec: WITH_RECOMMENDER as NetworkPolicyObject['spec'] };
  const s = reduce(reviewing(), { type: 'applied', policy: applied });
  expect([s.phase, s.message, s.token, s.tokenOpen, reviewOf(s.draft).changed, applyBody(s, 'netatlas').resourceVersion]).toStrictEqual([
    'editing',
    { tone: 'ok', text: 'Applied. The cluster now has this version.' },
    '',
    false,
    0,
    '48250',
  ]);
});

// A render made from the store before the write can arrive after it; the version Apply replaced is not newer.
it('keeps the applied version when a late render brings the version it replaced', () => {
  const applied: NetworkPolicyObject = { ...CART_ALLOW, metadata: { ...CART_ALLOW.metadata, resourceVersion: '48250' }, spec: WITH_RECOMMENDER as NetworkPolicyObject['spec'] };
  const s = run(reviewing(), { type: 'applied', policy: applied }, { type: 'cluster', policy: CART_ALLOW });
  expect([applyBody(s, 'netatlas').resourceVersion, specOf(s.draft), s.latest]).toStrictEqual(['48250', WITH_RECOMMENDER, null]);
});

it.each<[string, string]>([
  ["Kubernetes' refusal", 'Kubernetes refused the change: denied'],
  ['no answer in time', "The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version."],
])('keeps the draft and shows the message when refused: %s', (_name, message) => {
  const s = reduce(reviewing(), { type: 'refused', message });
  expect([s.phase, s.message, s.token, specOf(s.draft)]).toStrictEqual(['reviewing', { tone: 'warn', text: message }, '', WITH_RECOMMENDER]);
});

// The write names whose account it uses. With netatlas's, no token goes with it, also when the panel holds one; with the
// person's own, the token goes in this one body. Create mode sends the name in place of the resourceVersion.
it.each<[string, () => unknown, unknown]>([
  ["Apply with netatlas's account", () => applyBody(reviewing(), 'netatlas'), { as: 'netatlas', resourceVersion: '48213', spec: WITH_RECOMMENDER }],
  ['Apply with my own token', () => applyBody(reviewing(), 'token'), { as: 'token', token: 'secret-token', resourceVersion: '48213', spec: WITH_RECOMMENDER }],
  [
    "create with netatlas's account",
    () => createBody(reduce(startCreate(DEPLOYMENT_CLIENT), { type: 'token', token: 't' }), 'netatlas'),
    { as: 'netatlas', name: 'deployment-client', spec: clientSuggested.spec.spec },
  ],
  ['create with my own token', () => createBody(reduce(startCreate(DEPLOYMENT_CLIENT), { type: 'token', token: 't' }), 'token'), { as: 'token', token: 't', name: 'deployment-client', spec: clientSuggested.spec.spec }],
])("the write's body for %s", (_name, body, expected) => {
  expect(body()).toStrictEqual(expected);
});

describe('clearing', () => {
  const withMessage = () => reduce(reviewing(), { type: 'refused', message: 'Kubernetes refused the change: denied' });

  it.each<[string, SessionAction]>([
    ['toggle', { type: 'toggle', side: 'out' }],
    ['add', { type: 'add', side: 'out', input: { group: 'outside', kind: 'any', ports: '443' } }],
    ['remove', { type: 'remove', side: 'in', id: 'in:1:0' }],
    ['discard', { type: 'discard' }],
  ])('an edit clears the message: %s', (_name, action) => {
    expect(reduce(withMessage(), action).message).toBe(null);
  });

  it('closing the token panel forgets the token', () => {
    const s = reduce(reviewing(), { type: 'token-panel', open: false });
    expect([s.tokenOpen, s.token]).toStrictEqual([false, '']);
  });

  it('going back to editing closes the token panel and forgets the token', () => {
    const s = reduce(reviewing(), { type: 'back' });
    expect([s.phase, s.tokenOpen, s.token]).toStrictEqual(['editing', false, '']);
  });
});

describe('the Add rule menu and form', () => {
  it('opening a menu closes any form, and picking an option keeps the menu so the form knows its side', () => {
    const s = run(startSession(CART_ALLOW), { type: 'menu', menu: 'in:namespace' }, { type: 'form', form: { group: 'namespace', kind: 'labels', pod: '', ports: '' } });
    expect([s.menu, s.form]).toStrictEqual(['in:namespace', { group: 'namespace', kind: 'labels', pod: '', ports: '' }]);
  });

  it('adding a rule closes the menu and the form', () => {
    const s = run(startSession(CART_ALLOW), { type: 'menu', menu: 'in:namespace' }, { type: 'form', form: RECOMMENDER }, { type: 'add', side: 'in', input: RECOMMENDER });
    expect([s.menu, s.form, specOf(s.draft)]).toStrictEqual([null, null, WITH_RECOMMENDER]);
  });

  it('a form that does not parse adds nothing and stays open', () => {
    const bad = { group: 'namespace', kind: 'labels', pod: 'app=', ports: 'http' } as const;
    const s = run(startSession(CART_ALLOW), { type: 'menu', menu: 'in:namespace' }, { type: 'form', form: bad }, { type: 'add', side: 'in', input: bad });
    expect([s.menu, s.form, reviewOf(s.draft).changed]).toStrictEqual(['in:namespace', bad, 0]);
  });
});

it('discard goes back to the cluster version', () => {
  const s = run(startSession(CART_ALLOW), { type: 'toggle', side: 'in' }, { type: 'discard' });
  expect([isOpen(s.draft, 'in'), reviewOf(s.draft).changed, s.phase]).toStrictEqual([false, 0, 'editing']);
});

it.each<[string, () => Session, boolean, string]>([
  ['Copy YAML worked', reviewing, true, "{\"tone\":\"ok\",\"text\":\"Copied. Paste it over the policy's file in git.\"}"],
  // The YAML to select is shown on its own, since the review's text is the line difference with its marks.
  ['the browser blocked the copy', reviewing, false, '{"tone":"warn","text":"The browser blocked the copy. Select the YAML below and copy it.","select":true}'],
  // A policy that does not exist yet has no file in git to paste over.
  ['Copy YAML worked on a policy not created yet', () => startCreate(DEPLOYMENT_CLIENT), true, '{"tone":"ok","text":"Copied. Paste it into a file in git."}'],
])('copied: %s', (_name, session, ok, expected) => {
  expect(JSON.stringify(reduce(session(), { type: 'copied', ok }).message)).toBe(expected);
});

describe('reviewOf', () => {
  it('opening calls in removes Ingress from policyTypes and the 8-line ingress block', () => {
    const r = reviewOf(reduce(startSession(CART_ALLOW), { type: 'toggle', side: 'in' }).draft);
    expect([r.changes, r.diff.filter((l) => l.kind !== 'same').map((l) => `${l.kind === 'added' ? '+' : '-'} ${l.text}`)]).toStrictEqual([
      '9 lines changed, not saved',
      [
        '-     - Ingress',
        '-   ingress:',
        '-     - from:',
        '-         - podSelector:',
        '-             matchLabels:',
        '-               app: frontend',
        '-       ports:',
        '-         - port: 8080',
        '-           protocol: TCP',
      ],
    ]);
  });

  it('gives the YAML Copy YAML copies, without what the server keeps for itself', () => {
    expect(reviewOf(startSession(CART_ALLOW).draft).yaml.split('\n').slice(0, 6)).toStrictEqual([
      'apiVersion: networking.k8s.io/v1',
      'kind: NetworkPolicy',
      'metadata:',
      '  name: cart-allow',
      '  namespace: shop',
      '  labels:',
    ]);
  });
});

describe('saveState', () => {
  it.each<[string, SessionAction[], boolean, boolean, ReturnType<typeof saveState>]>([
    ['a draft with a side restricted, on a cluster netatlas reaches', [], true, true, { copy: true, apply: true, banner: null, applyNote: null }],
    [
      'both sides open',
      [
        { type: 'toggle', side: 'in' },
        { type: 'toggle', side: 'out' },
      ],
      true,
      true,
      { copy: false, apply: false, banner: 'Both sides are open, so this policy blocks nothing. netatlas does not delete policies: remove it with kubectl or from git.', applyNote: null },
    ],
    ['a cluster netatlas cannot reach', [], false, true, { copy: true, apply: false, banner: null, applyNote: 'netatlas cannot reach this cluster now, so it cannot apply. Copy YAML still works.' }],
    // A token sent over plain HTTP could be read on the way, so Apply needs HTTPS or localhost.
    [
      'a page without a secure context',
      [],
      true,
      false,
      { copy: true, apply: false, banner: null, applyNote: 'Apply needs netatlas to be opened over HTTPS or through kubectl port-forward, so the token is not sent in plain text. Copy YAML still works.' },
    ],
  ])('%s', (_name, actions, reachable, secure, expected) => {
    expect(saveState(run(startSession(CART_ALLOW), ...actions), reachable, secure)).toStrictEqual(expected);
  });
});

// The page renders again on every change in the cluster; the editor follows the cluster's version.
describe('a newer version of the policy in the cluster', () => {
  const NEWER: NetworkPolicyObject = {
    ...CART_ALLOW,
    metadata: { ...CART_ALLOW.metadata, resourceVersion: '48300' },
    spec: { ...CART_ALLOW.spec, ingress: [...(CART_ALLOW.spec.ingress ?? []), { from: [{ podSelector: { matchLabels: { app: 'gateway' } } }] }] },
  };
  const CHANGED = "This policy changed in the cluster since you started. Your draft is based on the older version.";

  it('restarts an untouched draft from it', () => {
    const s = reduce(startSession(CART_ALLOW), { type: 'cluster', policy: NEWER });
    expect([s.latest, applyBody(s, 'netatlas').resourceVersion, reviewOf(s.draft).changes]).toStrictEqual([null, '48300', 'No changes. This is what the cluster has now.']);
  });

  it('keeps a changed draft, says the cluster moved on, and shows the difference from the newer version', () => {
    const s = run(startSession(CART_ALLOW), { type: 'add', side: 'in', input: RECOMMENDER }, { type: 'cluster', policy: NEWER });
    const r = reviewOf(s.draft, s.latest ?? undefined);
    expect([staleNote(s), applyBody(s, 'netatlas').resourceVersion, specOf(s.draft), r.diff.filter((l) => l.kind !== 'same').map((l) => `${l.kind === 'added' ? '+' : '-'} ${l.text}`)]).toStrictEqual([
      CHANGED,
      '48213',
      WITH_RECOMMENDER,
      // The gateway rule the cluster added would go with a copy of this draft, so the review shows it removed.
      ['-               app: gateway', '+               app: recommender', '+       ports:', '+         - port: 8080', '+           protocol: TCP'],
    ]);
  });

  it("starts again from the cluster's version, and so does Discard", () => {
    const changed = run(startSession(CART_ALLOW), { type: 'add', side: 'in', input: RECOMMENDER }, { type: 'cluster', policy: NEWER });
    const restart = reduce(changed, { type: 'restart' }), discard = reduce(changed, { type: 'discard' });
    expect([restart, discard].map((s) => [staleNote(s), applyBody(s, 'netatlas').resourceVersion, reviewOf(s.draft).changed])).toStrictEqual([
      [null, '48300', 0],
      [null, '48300', 0],
    ]);
  });

  it('changes nothing for the version the draft began from', () => {
    const s = startSession(CART_ALLOW);
    expect(reduce(s, { type: 'cluster', policy: CART_ALLOW }) === s).toBe(true);
  });
});

// The suggestion page opens the editor on a policy the cluster does not have yet, which Create policy creates.
describe("create mode, on Kubescape's suggestion for traffic / client", () => {
  /** The YAML of deployment-client, measured with toYaml(forDisplay(...)) on the policy as it is: 53 lines. */
  const YAML_LINES = 53;

  it('starts editing with nothing open, in create mode, under the name Kubescape gave the policy', () => {
    const s = startCreate(DEPLOYMENT_CLIENT);
    expect(Object.fromEntries(Object.entries(s).filter(([key]) => key !== 'draft'))).toStrictEqual({
      phase: 'editing',
      menu: null,
      form: null,
      tokenOpen: false,
      token: '',
      message: null,
      latest: null,
      replaced: null,
      mode: 'create',
      name: 'deployment-client',
      created: false,
    });
  });

  // Nothing exists to compare the draft with, so the review shows every line of the policy as one it adds.
  it('reviews every line of the YAML as added, the policy named and placed as Kubescape wrote it', () => {
    const r = reviewOf(startCreate(DEPLOYMENT_CLIENT).draft);
    expect([r.changed, r.diff.length, [...new Set(r.diff.map((l) => l.kind))], r.lines.slice(0, 5)]).toStrictEqual([
      YAML_LINES,
      YAML_LINES,
      ['added'],
      ['apiVersion: networking.k8s.io/v1', 'kind: NetworkPolicy', 'metadata:', '  name: deployment-client', '  namespace: traffic'],
    ]);
  });

  // What the review says before the token is asked for, and what the route creates, is the name in the Name field.
  it('creates, reviews and copies the policy under the name typed in the Name field', () => {
    const s = run(startCreate(DEPLOYMENT_CLIENT), { type: 'name', name: 'client-egress' }, { type: 'token', token: 't' });
    expect([createBody(s, 'token').name, createLines(s, 'atlas-b', 'Your token goes to https://172.18.0.3:6443.')[0], reviewOf(s.draft).lines[3]]).toStrictEqual([
      'client-egress',
      'Create NetworkPolicy client-egress in traffic',
      '  name: client-egress',
    ]);
  });

  // The review is shown before the person picks whose account creates it, so its lines hold for either choice. The
  // last names where a token of the person's own goes: the page gives it the sentence tokenDestination makes from the
  // cluster's login (src/model/token-destination.ts), which the server knows and the editor does not.
  it('says what Create policy does, in which namespace and on which cluster, what is sent for either account, and where a token goes, before one is picked', () => {
    expect(createLines(startCreate(DEPLOYMENT_CLIENT), 'atlas-b', 'Your token goes to https://172.18.0.3:6443.')).toStrictEqual([
      'Create NetworkPolicy deployment-client in traffic',
      'This creates a new policy. It changes no policy that exists. If a policy named deployment-client is created in traffic before you apply, Kubernetes refuses this one and nothing changes.',
      'netatlas sends it to the cluster atlas-b in one request and keeps no copy of it. A token of your own is used for that request only and is not kept.',
      'Your token goes to https://172.18.0.3:6443.',
    ]);
  });

  // Kubernetes refuses a name that is not a DNS subdomain, so Create policy is not offered for one.
  it.each<[string, SessionAction[], boolean]>([
    ["the name Kubescape gave the policy, on a cluster netatlas reaches, over a secure context", [], true],
    ['a name with capital letters', [{ type: 'name', name: 'Deployment-Client' }], false],
  ])('Create policy offered: %s', (_name, actions, expected) => {
    expect(saveState(run(startCreate(DEPLOYMENT_CLIENT), ...actions), true, true).apply).toBe(expected);
  });

  // `open` is the words of `text` the page links to the policy of that name; a name rule links nowhere.
  it.each<[string, string, string[], ReturnType<typeof nameHint>]>([
    [
      'a name a NetworkPolicy of the namespace holds',
      'deployment-client',
      ['deployment-client'],
      { text: 'A NetworkPolicy named deployment-client exists in traffic: choose another name, or open it.', open: 'open it' },
    ],
    // A name Kubernetes would refuse gets the rule the create route refuses it with (KUBERNETES_NAME_RULE, src/server/apply.ts).
    ['a name that is not a Kubernetes name', 'Deployment-Client', [], { text: "Use lower case letters, digits, '-' and '.', starting and ending with a letter or digit, at most 253 characters.", open: null }],
    ['a name no NetworkPolicy of the namespace holds', 'deployment-client', ['server-allow'], null],
  ])('nameHint: %s', (_name, name, existing, expected) => {
    expect(nameHint(name, 'traffic', existing)).toStrictEqual(expected);
  });

  // A second request for the same name would only be refused with 409, so Create policy is no longer offered.
  it.each<[string, SessionAction[], [ReturnType<typeof reduce>['message'], boolean, string, boolean]]>([
    ['under the name Kubescape gave the policy', [], [{ tone: 'ok', text: 'Created deployment-client in traffic.' }, true, '', false]],
    ['under a name typed in the Name field', [{ type: 'name', name: 'client-egress' }], [{ tone: 'ok', text: 'Created client-egress in traffic.' }, true, '', false]],
  ])('after the create, %s: says so, keeps no token and offers no second create', (_name, actions, expected) => {
    const asking = run(startCreate(DEPLOYMENT_CLIENT), ...actions, { type: 'review' }, { type: 'token-panel', open: true }, { type: 'token', token: 't' });
    const s = reduce(asking, createdAs(asking.name));
    expect([s.message, s.created, s.token, saveState(s, true, true).apply]).toStrictEqual(expected);
  });

  // Discard starts the draft again from the suggestion, which still does not exist in the cluster.
  it("discard goes back to Kubescape's policy and stays in create mode", () => {
    const s = run(startCreate(DEPLOYMENT_CLIENT), { type: 'remove', side: 'out', id: 'out:0:0' }, { type: 'discard' });
    expect([s.mode, reviewOf(s.draft).changed, specOf(s.draft)]).toStrictEqual(['create', YAML_LINES, clientSuggested.spec.spec]);
  });

  // Ruling 14: the name is part of what Discard starts again from, as board K's reset does.
  it("discard gives the policy back the name Kubescape gave it, in the session and in the YAML", () => {
    const s = run(startCreate(DEPLOYMENT_CLIENT), { type: 'name', name: 'client-egress' }, { type: 'discard' });
    expect([s.name, reviewOf(s.draft).lines[3]]).toStrictEqual(['deployment-client', '  name: deployment-client']);
  });

  const toTheToken: SessionAction[] = [{ type: 'review' }, { type: 'token-panel', open: true }, { type: 'token', token: 't' }];

  it('a create that succeeds closes the token panel', () => {
    const asking = run(startCreate(DEPLOYMENT_CLIENT), ...toTheToken);
    expect([asking.tokenOpen, reduce(asking, createdAs('deployment-client')).tokenOpen]).toStrictEqual([true, false]);
  });

  // The message after the create links the whole of itself to the policy's editor page; any later message links nowhere.
  it.each<[string, SessionAction[], string | null]>([
    ['before any create', [], null],
    ['after the create', [...toTheToken, createdAs('deployment-client')], '/policies/atlas-b/traffic/networkpolicies/deployment-client'],
    ['after the create under a typed name', [{ type: 'name', name: 'client-egress' }, ...toTheToken, createdAs('client-egress')], '/policies/atlas-b/traffic/networkpolicies/client-egress'],
    ['after Copy YAML, once the create was made', [...toTheToken, createdAs('deployment-client'), { type: 'copied', ok: true }], null],
  ])('createdHref %s', (_name, actions, expected) => {
    expect(createdHref(run(startCreate(DEPLOYMENT_CLIENT), ...actions), 'atlas-b')).toBe(expected);
  });

  // Ruling 12, board K: a policy the cluster does not have yet has no line "changed" until the create succeeds. Then the
  // cluster holds what the draft is, and the line says what edit mode says of a draft the cluster holds as it is.
  it.each<[string, SessionAction[]]>([
    ['as Kubescape suggested it', []],
    ['renamed, with a row removed', [{ type: 'name', name: 'client-egress' }, { type: 'remove', side: 'out', id: 'out:0:0' }]],
    ['after a create Kubernetes refused', [...toTheToken, { type: 'refused', message: 'Kubernetes refused the change: denied' }]],
  ])('the line under the YAML pane title, before the create: %s', (_name, actions) => {
    expect(reviewOf(run(startCreate(DEPLOYMENT_CLIENT), ...actions).draft).changes).toBe('New policy, not created');
  });

  it('the line under the YAML pane title, after the create: no line changed from what the cluster holds now', () => {
    const r = reviewOf(run(startCreate(DEPLOYMENT_CLIENT), ...toTheToken, createdAs('deployment-client')).draft);
    expect([r.changes, r.changed]).toStrictEqual(['No changes. This is what the cluster has now.', 0]);
  });

  // The answer comes after the click, and the Name field and the rows stay live while the request is on its way: what
  // the cluster holds is what was sent, so the page names it, links to it and compares the draft with it.
  it('records the name and the policy that were sent, whatever the draft became while the create was on its way', () => {
    const atClick = run(startCreate(DEPLOYMENT_CLIENT), ...toTheToken);
    const sent = createBody(atClick, 'token');
    const after = run(atClick, { type: 'name', name: 'client-egress' }, { type: 'remove', side: 'out', id: 'out:0:0' }, { type: 'created', name: sent.name, spec: sent.spec });

    expect({ name: after.name, message: after.message, href: createdHref(after, 'atlas-b'), held: heldOf(after.draft) }).toStrictEqual({
      name: 'deployment-client',
      message: { tone: 'ok', text: 'Created deployment-client in traffic.' },
      href: '/policies/atlas-b/traffic/networkpolicies/deployment-client',
      held: DEPLOYMENT_CLIENT,
    });
  });

  // Create mode's notes name the button the page shows, Create policy, and a policy that does not exist yet.
  it.each<[string, SessionAction[], boolean, boolean, ReturnType<typeof saveState>]>([
    [
      'a cluster netatlas cannot reach',
      [],
      false,
      true,
      { copy: true, apply: false, banner: null, applyNote: 'netatlas cannot reach this cluster now, so it cannot create the policy. Copy YAML still works.' },
    ],
    [
      'a page without a secure context',
      [],
      true,
      false,
      { copy: true, apply: false, banner: null, applyNote: 'Create policy needs netatlas to be opened over HTTPS or through kubectl port-forward, so the token is not sent in plain text. Copy YAML still works.' },
    ],
    [
      'both sides open',
      [
        { type: 'toggle', side: 'in' },
        { type: 'toggle', side: 'out' },
      ],
      true,
      true,
      { copy: false, apply: false, banner: 'Both sides are open, so this policy would block nothing. Restrict a side before you create it.', applyNote: null },
    ],
    // An edit after the create clears its message; Create policy stays off, and the note says why and where to go.
    [
      'an edit after the create',
      [...toTheToken, createdAs('deployment-client'), { type: 'remove', side: 'out', id: 'out:0:0' }],
      true,
      true,
      { copy: true, apply: false, banner: null, applyNote: 'Created deployment-client in traffic: open it to change it.' },
    ],
  ])('saveState in create mode: %s', (_name, actions, reachable, secure, expected) => {
    expect(saveState(run(startCreate(DEPLOYMENT_CLIENT), ...actions), reachable, secure)).toStrictEqual(expected);
  });
});

// What the editor says when netatlas does not answer the request: an edit has a cluster's version to reload, a policy
// being created may or may not be in the cluster yet.
it.each<[string, Session, string]>([
  ['an edit', startSession(CART_ALLOW), "netatlas did not answer, so it cannot tell whether the change was applied. Reload to see the cluster's version."],
  ['a create', startCreate(DEPLOYMENT_CLIENT), 'netatlas did not answer, so it cannot tell whether the policy was created. Reload to see whether the cluster has it.'],
])('noAnswerText: %s', (_name, s, expected) => expect(noAnswerText(s)).toBe(expected));
