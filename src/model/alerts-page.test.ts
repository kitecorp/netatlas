import { describe, expect, it } from 'vitest';
import type { Alert } from './alerts';
import {
  alertsCell,
  alertsFilter,
  alertsLead,
  alertsTab,
  alertsTabLead,
  alertsView,
  EMPTY_READ_AFTER,
  EMPTY_READ_BEFORE,
  EMPTY_UNREAD,
  EMPTY_WORKLOAD_BEFORE,
  NO_MATCH,
  notReadText,
  refusedOffer,
  STATE_WORDS,
  type AlertRow,
  type AlertsFilter,
  type AlertsView,
} from './alerts-page';
import type { AgentRead, AlertsRead } from './alerts-status';
import { ALERTS_SHOP, ATLAS_B_AGENT, atlasB, CAPABILITY_ALERT, CP_ALERT, PROCESS_RULE, READ_RULES, recommenderAlert, SA_TOKEN_ALERT } from './fixtures/alerts';
import { PROD } from './fixtures/clusters';
import type { RuntimeRule } from './runtime-rules';
import type { ClusterSnapshot } from './types';

const REC = 'shop/Deployment/recommender';
const CART = 'shop/Deployment/cart';
const NOT_ANSWERING = 'the API server did not answer in 10 s';
const NO_BINDING_WORDS =
  'Kubescape has no rule binding in this cluster, so its node agent raises no alert. Runtime detection needs its chart values capabilities.runtimeDetection: enable and alertCRD.installDefault: true.';

const NO_FILTER: AlertsFilter = { namespaces: null, rule: null, severity: null, open: false, query: '' };

/** The shop's recommender alert of 09:58. */
const REC_0958 = recommenderAlert('2026-12-05T09:58:00.000Z');
/** The recorded alert of the rt shell, a namespace atlas-b's snapshot does not hold, read from atlas-b's node agent. */
const SHELL: Alert = { ...CP_ALERT, node: 'atlas-b-control-plane' };

const FAILED_AGENT: AgentRead = { pod: 'node-agent-fghij', node: 'atlas-b-worker', read: { state: 'failed', reason: NOT_ANSWERING }, unread: [], skipped: 0, from: null };
const REFUSED_AGENT: AgentRead = { ...ATLAS_B_AGENT, read: { state: 'refused' } };

const NOT_SERVED: AlertsRead['rules'] = { kind: 'read', served: false, rules: [], bindings: [] };
const NO_BINDING: AlertsRead['rules'] = { kind: 'read', served: true, rules: READ_RULES, bindings: [] };

/** One cluster's page with these filters. */
const viewOf = (s: ClusterSnapshot, filter: AlertsFilter = NO_FILTER): AlertsView => alertsView([s], filter, false);
/** The rows without their keys, which only tell rows apart. */
const shown = (v: AlertsView): Omit<AlertRow, 'key'>[] => v.rows.map(({ key: _key, ...row }) => row);
/** A snapshot of atlas-b that netatlas holds no alerts of. */
const NOTHING_KEPT: ClusterSnapshot = { ...PROD, name: 'atlas-b', resources: ALERTS_SHOP };

describe('the filters of the Alerts page', () => {
  it('are read from the address', () => {
    expect(alertsFilter({ ns: ['shop', 'rt'], rule: 'R0001', severity: '5', open: '1', q: ' cp ' })).toStrictEqual<AlertsFilter>({
      namespaces: ['shop', 'rt'],
      rule: 'R0001',
      severity: 5,
      open: true,
      query: 'cp',
    });
  });

  it.each<[string, string]>([
    ['not a number', 'x'],
    ['below 1', '0'],
  ])('leave out a lowest severity that is %s', (_case, severity) => {
    expect(alertsFilter({ severity }).severity).toBe(null);
  });

  it('are none in an address without them', () => {
    expect(alertsFilter({})).toStrictEqual<AlertsFilter>(NO_FILTER);
  });
});

describe('the lead lines', () => {
  it.each<[string, string, string]>([
    ['of one cluster', alertsLead('atlas-b'), "What Kubescape's node agent detected in atlas-b, newest first, read from its log."],
    ['of every cluster', alertsLead(null), "What Kubescape's node agent detected in each cluster, newest first, read from its log."],
    ["of a workload's tab", alertsTabLead('shop', 'recommender'), "What Kubescape's node agent detected in shop / recommender, newest first, read from its log."],
  ])('%s', (_case, actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe('the state of a cluster', () => {
  it('says netatlas has not read the logs yet before the first poll', () => {
    const v = viewOf(NOTHING_KEPT);

    expect([v.state, v.rows, v.line, notReadText('atlas-b')]).toStrictEqual([{ kind: 'not-read' }, [], null, "netatlas has not read the node agents' logs in atlas-b yet."]);
  });

  it('has these words for each state that replaces the table', () => {
    expect(STATE_WORDS).toStrictEqual({
      'not-installed': 'Kubescape is not installed in this cluster',
      'no-agent': "Kubescape's node agent does not run in this cluster, so nothing detects threats here.",
      refused: "netatlas may not read the node agent's log here.",
      'no-binding': NO_BINDING_WORDS,
    });
  });

  // Kubescape's rules are a kind its chart installs, so a cluster that does not serve them has no Kubescape.
  it.each<[string, AlertsRead['rules'], string]>([
    ['Kubescape is not installed when no node agent runs and its rules are not served', NOT_SERVED, 'not-installed'],
    ['no node agent runs when its rules are served', NO_BINDING, 'no-agent'],
    ['no node agent runs when netatlas may not list the rules', { kind: 'forbidden' }, 'no-agent'],
  ])('%s', (_case, rules, kind) => {
    expect(viewOf(atlasB([], { agents: [], rules })).state).toStrictEqual({ kind });
  });

  it('is that netatlas may not read the log when every node agent refused it and no alert is kept', () => {
    const v = viewOf(atlasB([], { agents: [REFUSED_AGENT] }));

    expect([v.state, v.rows]).toStrictEqual([{ kind: 'refused' }, []]);
  });

  it('is that Kubescape has no rule binding when none is read and no alert is kept', () => {
    expect(viewOf(atlasB([], { rules: NO_BINDING })).state).toStrictEqual({ kind: 'no-binding' });
  });

  // What was read is never hidden: a node agent that ignores the bindings, or one netatlas may no longer read, still
  // shows the alerts kept, with the state's words above them.
  it('gives way to the table when alerts are kept, the log refused', () => {
    const v = viewOf(atlasB([REC_0958], { agents: [REFUSED_AGENT] }));

    expect([v.state, v.banners]).toStrictEqual([{ kind: 'table' }, [{ text: "netatlas may not read the node agent's log here.", warn: true }]]);
  });

  it('gives way to the table when alerts are kept, no rule binding read', () => {
    const rules: RuntimeRule[] = Array.from({ length: 34 }, (_, i) => ({ ...PROCESS_RULE, id: `R${String(i).padStart(4, '0')}`, name: `rule ${i}`, enabled: i < 30 }));
    const v = viewOf(atlasB([REC_0958], { rules: { kind: 'read', served: true, rules, bindings: [] } }));

    expect([v.state, v.banners, v.line?.after]).toStrictEqual([{ kind: 'table' }, [{ text: NO_BINDING_WORDS, warn: false }], '. Rules on: 30 of 34, in 0 rule bindings.']);
  });
});

describe('the table of one cluster', () => {
  it("shows an alert of the shop's recommender with the line of what was read", () => {
    const v = viewOf(atlasB([REC_0958]));

    expect([v.state, v.line, v.banners, shown(v), v.clusters]).toStrictEqual([
      { kind: 'table' },
      { before: 'Read from 1 of 1 node agents, last at ', at: '2026-12-05T10:00:00.000Z', after: '. Rules on: 2 of 3, in 1 rule binding.' },
      [],
      [
        {
          cluster: 'atlas-b',
          at: '2026-12-05T09:58:00.000Z',
          workload: { text: 'shop / recommender', href: '/workloads/atlas-b/shop/Deployment/recommender/alerts' },
          container: 'app',
          rule: 'R0001 Unexpected process launched',
          severity: 'severity 1',
          message: 'Unexpected process launched: cp with PID 32303',
          process: '/bin/cp /bin/busybox /dev/shm/echo',
          node: 'atlas-b-control-plane',
        },
      ],
      false,
    ]);
  });

  it("finds the workload of an alert that names none by its pod, while the pod runs", () => {
    expect(shown(viewOf(atlasB([{ ...REC_0958, workload: null }]))).map((row) => row.workload)).toStrictEqual([
      { text: 'shop / recommender', href: '/workloads/atlas-b/shop/Deployment/recommender/alerts' },
    ]);
  });

  // The pod that raised the alert is gone, as after a rollout, while its workload is still held.
  it('finds the workload an alert names when its pod no longer runs', () => {
    expect(shown(viewOf(atlasB([{ ...REC_0958, pod: 'recommender-587c8cb65-gone' }]))).map((row) => row.workload)).toStrictEqual([
      { text: 'shop / recommender', href: '/workloads/atlas-b/shop/Deployment/recommender/alerts' },
    ]);
  });

  // The cluster holds neither the workload nor the pod, so the row names the pod and links nowhere.
  it('names the pod, with no link, of an alert whose workload the cluster does not hold', () => {
    expect(shown(viewOf(atlasB([SHELL]))).map((row) => row.workload)).toStrictEqual([{ text: 'pod shell-5d8858fd7d-rk7qd', href: null }]);
  });

  it('lists the newest alert first', () => {
    const v = viewOf(atlasB([REC_0958, recommenderAlert('2026-12-05T09:59:00.000Z')]));

    expect(v.rows.map((row) => row.at)).toStrictEqual(['2026-12-05T09:59:00.000Z', '2026-12-05T09:58:00.000Z']);
  });

  it('lists the rules in force with the bindings that bind each, counting the rules on', () => {
    expect(viewOf(atlasB([REC_0958])).fold).toStrictEqual({
      count: 2,
      rows: [
        { cluster: 'atlas-b', id: 'R0001', name: 'Unexpected process launched', on: 'on', severity: 'severity 1', tactic: 'TA0002', technique: 'T1059', bindings: 'all-rules-all-pods' },
        { cluster: 'atlas-b', id: 'R0002', name: 'Files Access Anomalies in container', on: 'off', severity: 'severity 1', tactic: 'TA0009', technique: 'T1005', bindings: 'none' },
        { cluster: 'atlas-b', id: 'R1000', name: 'Process Executed from /dev/shm', on: 'on', severity: 'severity 8', tactic: 'TA0002', technique: 'T1059', bindings: 'none' },
      ],
    });
  });

  it('lists no rules in force when netatlas may not list them', () => {
    expect(viewOf(atlasB([REC_0958], { rules: { kind: 'forbidden' } })).fold).toBe(null);
  });
});

describe('the line above the table', () => {
  it('counts a node agent netatlas could not read, and says why in a banner', () => {
    const v = viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT] }));

    expect([v.line?.before, v.banners]).toStrictEqual([
      'Read from 1 of 2 node agents, last at ',
      [{ text: 'netatlas could not read the log of 1 of 2 node agents: the API server did not answer in 10 s.', warn: true }],
    ]);
  });

  it('says why in one banner for each reason, a role that refuses the log among them', () => {
    const refusedWorker: AgentRead = { ...FAILED_AGENT, pod: 'node-agent-klmno', node: 'atlas-b-worker2', read: { state: 'refused' } };
    const v = viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT, refusedWorker] }));

    expect(v.banners).toStrictEqual([
      { text: 'netatlas could not read the log of 1 of 3 node agents: the API server did not answer in 10 s.', warn: true },
      { text: "netatlas could not read the log of 1 of 3 node agents: netatlas's role may not read its log.", warn: true },
    ]);
  });

  it.each<[string, AlertsRead['rules'], string]>([
    ['says netatlas may not list the rules', { kind: 'forbidden' }, ". netatlas's role may not list Kubescape's rules and rule bindings."],
    ['says why netatlas could not list the rules', { kind: 'failed', reason: 'the API server answered 500' }, ". netatlas could not list Kubescape's rules and rule bindings: the API server answered 500."],
  ])('%s', (_case, rules, after) => {
    expect(viewOf(atlasB([REC_0958], { rules })).line?.after).toBe(after);
  });
});

describe('the banners of lines netatlas could not read', () => {
  const node3 = (count: number, skipped: number): AgentRead => ({ ...ATLAS_B_AGENT, node: 'node-3', unread: [{ field: 'RuntimeK8sDetails.namespace', count }], skipped });

  // A read that cannot hold what one second wrote goes on at the next second, so the rest of that second is not read:
  // one long line or many short ones.
  it('name the node, the field each alert line lacks, and a part of the log skipped once', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [node3(2, 1)] })).banners).toStrictEqual([
      { text: 'netatlas could not read 2 alert lines of node-3: RuntimeK8sDetails.namespace.', warn: true },
      { text: 'netatlas skipped part of the log of node-3 once: more than the 4 MiB it reads at once was written within one second.', warn: true },
    ]);
  });

  it('count one line, and parts of the log skipped several times', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [node3(1, 3)] })).banners).toStrictEqual([
      { text: 'netatlas could not read 1 alert line of node-3: RuntimeK8sDetails.namespace.', warn: true },
      { text: 'netatlas skipped part of the log of node-3 3 times: more than the 4 MiB it reads at once was written within one second.', warn: true },
    ]);
  });

  it('give one banner for each node agent that skipped part of its log', () => {
    const agents: AgentRead[] = [
      { ...ATLAS_B_AGENT, skipped: 1 },
      { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker', skipped: 2 },
      { ...ATLAS_B_AGENT, pod: 'node-agent-klmno', node: 'atlas-b-worker2' },
    ];

    expect(viewOf(atlasB([REC_0958], { agents })).banners).toStrictEqual([
      { text: 'netatlas skipped part of the log of atlas-b-control-plane once: more than the 4 MiB it reads at once was written within one second.', warn: true },
      { text: 'netatlas skipped part of the log of atlas-b-worker 2 times: more than the 4 MiB it reads at once was written within one second.', warn: true },
    ]);
  });
});

// netatlas keeps the newest 2,000 alerts of a cluster, so a list that reached the limit is not all that was raised.
describe('the banner of a cluster whose alerts were cut at the limit', () => {
  // It says what netatlas chose to keep, not something it could not read, so it is no warning.
  it.each<[string, boolean, AlertsView['banners']]>([
    ['is shown when the alerts were cut', true, [{ text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false }]],
    ['is not shown when they were not', false, []],
  ])('%s', (_case, cut, banners) => {
    expect(viewOf(atlasB([REC_0958], {}, { cut })).banners).toStrictEqual(banners);
  });

  it('comes after the banners of what netatlas could not read', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT] }, { cut: true })).banners).toStrictEqual([
      { text: 'netatlas could not read the log of 1 of 2 node agents: the API server did not answer in 10 s.', warn: true },
      { text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false },
    ]);
  });

  it("is shown on a workload's Alerts tab too", () => {
    expect(alertsTab(atlasB([REC_0958, SHELL], {}, { cut: true }), REC).banners).toStrictEqual([{ text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false }]);
  });
});

describe('an empty table', () => {
  it('names what was read and since when, and what netatlas cannot see', () => {
    expect([viewOf(atlasB([])).empty, EMPTY_READ_BEFORE, EMPTY_READ_AFTER]).toStrictEqual([
      { kind: 'read', since: '2026-12-05T09:00:00.000Z' },
      "No alert in the node agents' logs read since ",
      '. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.',
    ]);
  });

  it('says no alert matches when the filters leave none', () => {
    expect([viewOf(atlasB([REC_0958]), { ...NO_FILTER, rule: 'R0004' }).empty, NO_MATCH]).toStrictEqual([{ kind: 'filtered' }, 'No alert matches these filters.']);
  });

  it('says nothing under a table that shows a row', () => {
    expect(viewOf(atlasB([REC_0958])).empty).toBe(null);
  });

  // The sentence says the logs were read since a time, so it is shown only where some node agent's log was read, and
  // its time is that of a cluster where one was. Where none was, the banners above say why.
  const NOT_INSTALLED_A: ClusterSnapshot = { ...atlasB([], { agents: [], rules: NOT_SERVED }, { since: '2026-12-05T08:00:00.000Z' }), name: 'atlas-a' };
  const PENDING: AgentRead = { ...ATLAS_B_AGENT, read: { state: 'failed', reason: 'its pod is Pending' } };
  it.each<[string, AlertsView, AlertsView['empty']]>([
    [
      'says no node agent\'s log was read, with every cluster shown and no node agent anywhere',
      alertsView([NOT_INSTALLED_A, atlasB([], { agents: [], rules: NO_BINDING })], NO_FILTER, true),
      { kind: 'unread' },
    ],
    ["says no node agent's log was read, in a cluster whose one node agent's pod is Pending", viewOf(atlasB([], { agents: [PENDING] })), { kind: 'unread' }],
    [
      'takes its time from the cluster where a node agent was read, not from an older one where none was',
      alertsView([NOT_INSTALLED_A, atlasB([])], NO_FILTER, true),
      { kind: 'read', since: '2026-12-05T09:00:00.000Z' },
    ],
  ])('%s', (_case, v, expected) => {
    expect(v.empty).toStrictEqual(expected);
  });

  it("says netatlas has read no node agent's log in these words", () => {
    expect(EMPTY_UNREAD).toBe("netatlas has read no node agent's log.");
  });
});

// The logs may hold other workloads' alerts, so a workload's tab speaks of that workload alone.
describe("the empty Alerts tab of a workload", () => {
  it('says no alert of this workload was read since the first listing', () => {
    expect([alertsTab(atlasB([SHELL]), REC).empty, EMPTY_WORKLOAD_BEFORE]).toStrictEqual([
      { kind: 'read-workload', since: '2026-12-05T09:00:00.000Z' },
      "No alert of this workload in the node agents' logs read since ",
    ]);
  });

  // Alerts older than the oldest kept were dropped at the limit, so the list covers only the time from that alert on.
  it("takes its time from the oldest alert kept in a cluster whose alerts were cut at the limit", () => {
    const others = [
      { ...SHELL, at: '2026-12-05T09:40:00.000Z' },
      { ...SHELL, at: '2026-12-05T09:30:00.000Z' },
    ];

    expect(alertsTab(atlasB(others, {}, { cut: true }), REC).empty).toStrictEqual({ kind: 'read-workload', since: '2026-12-05T09:30:00.000Z' });
  });
});

// The shop's recommender (severity 1), kind's local-path-provisioner (severity 5) and a pod of alert-sink, a namespace
// the snapshot does not hold (severity 1), newest first in that order.
describe('the filters keep', () => {
  const kept = atlasB([
    REC_0958,
    { ...SA_TOKEN_ALERT, at: '2026-12-05T09:57:00.000Z', node: 'atlas-b-control-plane' },
    { ...CAPABILITY_ALERT, at: '2026-12-05T09:56:00.000Z', node: 'atlas-b-control-plane' },
  ]);
  const PROCESS = 'R0001 Unexpected process launched';
  const TOKEN = 'R0006 Unexpected service account token access';
  const CAPABILITY = 'R0004 Linux Capabilities Anomalies in container';

  it.each<[string, AlertsFilter, string[]]>([
    ['the alerts of a lowest severity or more', { ...NO_FILTER, severity: 5 }, [TOKEN]],
    ['the alerts of one rule', { ...NO_FILTER, rule: 'R0004' }, [CAPABILITY]],
    // A pod the cluster does not hold has no workload to be open.
    ['the alerts of open workloads, not of a pod the cluster does not hold', { ...NO_FILTER, open: true }, [PROCESS, TOKEN]],
    ['an alert whose process holds the search', { ...NO_FILTER, query: 'busybox' }, [PROCESS]],
    ['an alert whose rule holds the search', { ...NO_FILTER, query: 'R0006' }, [TOKEN]],
    ['an alert whose process holds the search in other letters', { ...NO_FILTER, query: 'BusyBox' }, [PROCESS]],
    ['an alert whose rule holds the search in other letters', { ...NO_FILTER, query: 'r0006' }, [TOKEN]],
    ['the alerts of the namespaces chosen', { ...NO_FILTER, namespaces: ['shop'] }, [PROCESS]],
  ])('%s', (_case, filter, rules) => {
    expect(viewOf(kept, filter).rows.map((row) => row.rule)).toStrictEqual(rules);
  });

  // An alert above the lowest severity is kept as well as one at it.
  it('the alerts at a lowest severity and above it', () => {
    const devShm: Alert = { ...REC_0958, ruleId: 'R1000', ruleName: 'Process Executed from /dev/shm', severity: 8, at: '2026-12-05T09:55:00.000Z' };
    const v = viewOf(atlasB([REC_0958, { ...SA_TOKEN_ALERT, at: '2026-12-05T09:57:00.000Z', node: 'atlas-b-control-plane' }, devShm]), { ...NO_FILTER, severity: 5 });

    expect(v.rows.map((row) => row.rule)).toStrictEqual([TOKEN, 'R1000 Process Executed from /dev/shm']);
  });

  // payments' postgres is held by the snapshot and selected by a policy, so it is not open.
  it('the alerts of open workloads, not of a workload the snapshot holds that is not open', () => {
    const postgres: Alert = { ...REC_0958, namespace: 'payments', pod: 'postgres-0', workload: { namespace: 'payments', kind: 'Deployment', name: 'postgres' }, at: '2026-12-05T09:54:00.000Z' };
    const all = viewOf(atlasB([REC_0958, postgres]));
    const open = viewOf(atlasB([REC_0958, postgres]), { ...NO_FILTER, open: true });

    expect([all.rows.map((row) => row.workload.text), open.rows.map((row) => row.workload.text)]).toStrictEqual([['shop / recommender', 'payments / postgres'], ['shop / recommender']]);
  });

  // The severities of the rules read are offered too: Kubescape's own rules reach above any alert kept.
  it('offer the namespaces and rules of the alerts kept, and the severities of those and of the rules', () => {
    expect(viewOf(kept).options).toStrictEqual({ namespaces: ['alert-sink', 'local-path-storage', 'shop'], rules: ['R0001', 'R0004', 'R0006'], severities: [1, 5, 8] });
  });
});

describe('every cluster on one page', () => {
  const NOT_INSTALLED_A: ClusterSnapshot = { ...atlasB([], { at: '2026-12-05T09:59:30.000Z', agents: [], rules: NOT_SERVED }), name: 'atlas-a' };

  it("shows the rows of atlas-b, and atlas-a's state as a banner", () => {
    const v = alertsView([NOT_INSTALLED_A, atlasB([REC_0958])], NO_FILTER, true);

    expect([v.state, v.clusters, v.rows.map((row) => row.cluster), v.banners, v.line]).toStrictEqual([
      { kind: 'table' },
      true,
      ['atlas-b'],
      [{ text: 'atlas-a: Kubescape is not installed in this cluster.', warn: false }],
      { before: 'Read from 1 of 1 node agents, last at ', at: '2026-12-05T09:59:30.000Z', after: '. Rules on: 2 of 3, in 1 rule binding.' },
    ]);
  });

  // A sentence that already names its cluster is not given the cluster's name a second time.
  it.each<[string, ClusterSnapshot, AlertsView['banners'][number]]>([
    ['a cluster not read yet', { ...NOTHING_KEPT, name: 'atlas-a' }, { text: "netatlas has not read the node agents' logs in atlas-a yet.", warn: false }],
    [
      'a cluster whose node agents could not be listed',
      { ...NOTHING_KEPT, name: 'atlas-a', alerts: { read: null, failed: { at: '2026-12-05T10:00:00.000Z', reason: NOT_ANSWERING }, since: null, alerts: [], cut: false } },
      { text: 'netatlas could not list the node agents in atlas-a: the API server did not answer in 10 s.', warn: true },
    ],
    [
      'a cluster whose alerts were cut at the limit',
      { ...atlasB([REC_0958], {}, { cut: true }), name: 'atlas-a' },
      { text: 'netatlas keeps the newest 2,000 alerts of atlas-a, so older ones are not listed.', warn: false },
    ],
  ])('gives no prefix to the banner of %s', (_case, atlasA, banner) => {
    expect(alertsView([atlasA, atlasB([REC_0958])], NO_FILTER, true).banners).toStrictEqual([banner]);
  });

  // A banner that says netatlas could not or may not read something is a warning; a cluster's own state is not.
  it.each<[string, ClusterSnapshot, AlertsView['banners'][number]]>([
    [
      'a cluster where no node agent runs, as plain',
      { ...atlasB([], { agents: [], rules: NO_BINDING }), name: 'atlas-a' },
      { text: "atlas-a: Kubescape's node agent does not run in this cluster, so nothing detects threats here.", warn: false },
    ],
    [
      'a cluster whose role refuses the log, as a warning',
      { ...atlasB([], { agents: [REFUSED_AGENT] }), name: 'atlas-a' },
      { text: "atlas-a: netatlas may not read the node agent's log here.", warn: true },
    ],
    [
      'a cluster whose rules netatlas may not list, as a warning',
      { ...atlasB([], { rules: { kind: 'forbidden' } }), name: 'atlas-a' },
      { text: "atlas-a: netatlas's role may not list Kubescape's rules and rule bindings.", warn: true },
    ],
    [
      'a cluster whose rules netatlas could not list, as a warning',
      { ...atlasB([], { rules: { kind: 'failed', reason: 'the API server answered 500' } }), name: 'atlas-a' },
      { text: "atlas-a: netatlas could not list Kubescape's rules and rule bindings: the API server answered 500.", warn: true },
    ],
  ])('shows the banner of %s', (_case, atlasA, banner) => {
    expect(alertsView([atlasA, atlasB([REC_0958])], NO_FILTER, true).banners).toStrictEqual([banner]);
  });

  // Of alerts at one time, the rows go by cluster, then by node, then in the order kept.
  it('orders alerts at one time by cluster, then node', () => {
    const atlasA: ClusterSnapshot = { ...atlasB([{ ...REC_0958, pod: 'a' }]), name: 'atlas-a' };
    const b = atlasB([
      { ...REC_0958, pod: 'b-node-2', node: 'node-2' },
      { ...REC_0958, pod: 'b-node-1', node: 'node-1' },
    ]);
    const v = alertsView([b, atlasA], NO_FILTER, true);

    expect(v.rows.map((row) => [row.cluster, row.node])).toStrictEqual([
      ['atlas-a', 'atlas-b-control-plane'],
      ['atlas-b', 'node-1'],
      ['atlas-b', 'node-2'],
    ]);
  });
});

describe('the Alerts cell of a workload in the Workloads list', () => {
  // The cell counts the alerts of the 24 hours before the last read: the one of 4 December at 09:59 is older.
  const TWO_DAYS = [REC_0958, recommenderAlert('2026-12-04T09:59:00.000Z')];

  it.each<[string, ClusterSnapshot, string]>([
    ['counts the alerts of the 24 hours before the last read', atlasB(TWO_DAYS), '1'],
    ['says there may be more while a node agent could not be read', atlasB(TWO_DAYS, { agents: [ATLAS_B_AGENT, FAILED_AGENT] }), '1 or more'],
    [
      'says there may be more while a node agent has alert lines netatlas could not read',
      atlasB(TWO_DAYS, { agents: [{ ...ATLAS_B_AGENT, unread: [{ field: 'msg', count: 1 }] }] }),
      '1 or more',
    ],
    [
      "says there may be more while part of a node agent's log was skipped",
      atlasB(TWO_DAYS, { agents: [{ ...ATLAS_B_AGENT, skipped: 1 }] }),
      '1 or more',
    ],
    // The agents read before are kept, yet the newest poll could not list them, so an alert may be among what it did not read.
    [
      'says there may be more while the newest poll could not list the node agents',
      atlasB(TWO_DAYS, {}, { failed: { at: '2026-12-05T10:00:30.000Z', reason: NOT_ANSWERING } }),
      '1 or more',
    ],
    ['is 0 for a workload with no alert', atlasB([SHELL]), '0'],
  ])('%s', (_case, s, expected) => {
    expect(alertsCell(s, REC)).toBe(expected);
  });

  // The alerts dropped at the limit are older than every alert kept, so the count of the 24 hours may be too low only
  // while those hours reach back past the oldest alert the cluster keeps.
  it.each<[string, ClusterSnapshot, string]>([
    ['says there may be more when the alerts were cut and the oldest kept is within the 24 hours', atlasB([REC_0958], {}, { cut: true }), '1 or more'],
    ['counts exactly when the alerts were cut and the oldest kept is older than the 24 hours', atlasB(TWO_DAYS, {}, { cut: true }), '1'],
    ["counts exactly when the alerts were cut and the oldest kept, another workload's, is older than the 24 hours", atlasB([REC_0958, SHELL], {}, { cut: true }), '1'],
    ['counts exactly when the alerts were not cut, the oldest kept within the 24 hours', atlasB([REC_0958]), '1'],
    // Read at 10:00, the 24 hours start at 10:00 on 4 December: an alert at that instant is counted, and an alert dropped
    // at the limit may share its time.
    ['counts an alert at exactly the start of the 24 hours', atlasB([recommenderAlert('2026-12-04T10:00:00.000Z')]), '1'],
    [
      'says there may be more when the alerts were cut and the oldest kept is exactly at the start of the 24 hours',
      atlasB([recommenderAlert('2026-12-04T10:00:00.000Z')], {}, { cut: true }),
      '1 or more',
    ],
  ])('%s', (_case, s, expected) => {
    expect(alertsCell(s, REC)).toBe(expected);
  });

  // A node agent's first read takes its last lines, which may be minutes of a busy log: an alert older than its first
  // line is not known, so while the 24 hours start at or before that line the count may be higher. Read at 10:00, the
  // 24 hours start at 10:00 on 4 December.
  const firstLineAt = (from: string | null) => atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, from }] });
  it.each<[string, ClusterSnapshot, string, string]>([
    ['a workload with an alert, when a first read began within the 24 hours', firstLineAt('2026-12-05T09:30:00.000Z'), REC, '1 or more'],
    ['a workload with none, when a first read began within the 24 hours', firstLineAt('2026-12-05T09:30:00.000Z'), CART, '0 or more'],
    ['a workload with an alert, when a first read began exactly at the start of the 24 hours', firstLineAt('2026-12-04T10:00:00.000Z'), REC, '1 or more'],
    ['a workload with an alert, when a first read began just before the 24 hours', firstLineAt('2026-12-04T09:59:59.999Z'), REC, '1'],
    ['a workload with an alert, when every first read held the start of its log', firstLineAt(null), REC, '1'],
  ])('counts %s', (_case, s, id, expected) => {
    expect(alertsCell(s, id)).toBe(expected);
  });

  // A count netatlas did not compute is never 0: the cell says the state instead.
  it.each<[string, ClusterSnapshot, string]>([
    ['before the first poll', NOTHING_KEPT, 'reading the node agents'],
    ['while no poll listed the node agents yet', { ...NOTHING_KEPT, alerts: { read: null, failed: null, since: null, alerts: [], cut: false } }, 'reading the node agents'],
    [
      'when no poll could list the node agents',
      { ...NOTHING_KEPT, alerts: { read: null, failed: { at: '2026-12-05T10:00:00.000Z', reason: NOT_ANSWERING }, since: null, alerts: [], cut: false } },
      'cannot list the node agents',
    ],
    ['when Kubescape is not installed', atlasB([], { agents: [], rules: NOT_SERVED }), 'Kubescape is not installed'],
    ['when no node agent runs', atlasB([], { agents: [], rules: NO_BINDING }), 'no node agent runs'],
    ['when netatlas may not read the log', atlasB([], { agents: [REFUSED_AGENT] }), "may not read the node agent's log"],
    ['when Kubescape has no rule binding and no alert is kept', atlasB([], { rules: NO_BINDING }), 'no rule binding'],
  ])('%s', (_case, s, expected) => {
    expect(alertsCell(s, REC)).toBe(expected);
  });
});

it("a workload's Alerts tab shows its alerts alone, with no Cluster column", () => {
  const v = alertsTab(atlasB([REC_0958, SHELL]), REC);

  expect([v.rows.map((row) => row.workload.text), v.clusters]).toStrictEqual([['shop / recommender'], false]);
});

// A cluster added on the page gets its access by being set up, so no command of the chart grants the log there.
describe('what the refused state offers', () => {
  it.each<[string, boolean, boolean, ReturnType<typeof refusedOffer>]>([
    [
      'for a cluster added on the page, to a person who may write: set it up again, with a link',
      true,
      true,
      {
        sentence: 'Set it up again: paste a kubeconfig for atlas-b.',
        link: { text: 'Set it up again', href: '/clusters/add?name=atlas-b', label: 'Set it up again: atlas-b' },
      },
    ],
    ['for a cluster added on the page, to a person who may not write: the sentence alone', true, false, { sentence: 'Set it up again: paste a kubeconfig for atlas-b.', link: null }],
  ])('%s', (_case, added, writes, expected) => {
    expect(refusedOffer('atlas-b', added, writes)).toStrictEqual(expected);
  });

  it("nothing for a cluster of the chart's settings, whose hints are the chart's commands", () => {
    expect(refusedOffer('atlas-a', false, true)).toBe(null);
  });
});
