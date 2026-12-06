import { describe, expect, it } from 'vitest';
import type { Alert } from './alerts';
import {
  alertsCell,
  alertsDay,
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

const FAILED_AGENT: AgentRead = { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker', read: { state: 'failed', reason: NOT_ANSWERING } };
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

    expect([v.state, v.banners]).toStrictEqual([{ kind: 'table' }, [{ text: "netatlas may not read the node agent's log here.", warn: true, id: `refused:atlas-b` }]]);
  });

  it('gives way to the table when alerts are kept, no rule binding read', () => {
    const rules: RuntimeRule[] = Array.from({ length: 34 }, (_, i) => ({ ...PROCESS_RULE, id: `R${String(i).padStart(4, '0')}`, name: `rule ${i}`, enabled: i < 30 }));
    const v = viewOf(atlasB([REC_0958], { rules: { kind: 'read', served: true, rules, bindings: [] } }));

    expect([v.state, v.banners, v.line?.after]).toStrictEqual([{ kind: 'table' }, [{ text: NO_BINDING_WORDS, warn: false, id: `no-binding:atlas-b` }], '. Rules on: 30 of 34, in 0 rule bindings.']);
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
      [{ text: 'netatlas could not read the log of 1 of 2 node agents: the API server did not answer in 10 s.', warn: true, id: `log-not-read:atlas-b:${NOT_ANSWERING}` }],
    ]);
  });

  it('says why in one banner for each reason, a role that refuses the log among them', () => {
    const refusedWorker: AgentRead = { ...FAILED_AGENT, pod: 'node-agent-klmno', node: 'atlas-b-worker2', read: { state: 'refused' } };
    const v = viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT, refusedWorker] }));

    expect(v.banners).toStrictEqual([
      { text: 'netatlas could not read the log of 1 of 3 node agents: the API server did not answer in 10 s.', warn: true, id: `log-not-read:atlas-b:${NOT_ANSWERING}` },
      { text: "netatlas could not read the log of 1 of 3 node agents: netatlas's role may not read its log.", warn: true, id: `log-not-read:atlas-b:netatlas's role may not read its log` },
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
  const node3 = (count: number, skipped: number): AgentRead => ({
    ...ATLAS_B_AGENT,
    node: 'node-3',
    unread: [{ field: 'RuntimeK8sDetails.namespace', count, newest: '2026-12-05T09:00:00.000Z' }],
    skipped,
  });

  // A read that cannot hold what one second wrote goes on at the next second, so the rest of that second is not read:
  // one long line or many short ones.
  it('name the node, the field each alert line lacks, and a part of the log skipped once', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [node3(2, 1)] })).banners).toStrictEqual([
      { text: 'netatlas could not read 2 alert lines of node-3: RuntimeK8sDetails.namespace.', warn: true, id: `unread-lines:atlas-b:node-3:RuntimeK8sDetails.namespace` },
      { text: 'netatlas may have skipped part of the log of node-3 once: one second of it filled the 4 MiB netatlas reads at once.', warn: true, id: `skipped:atlas-b:node-3` },
    ]);
  });

  it('count one line, and parts of the log skipped several times', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [node3(1, 3)] })).banners).toStrictEqual([
      { text: 'netatlas could not read 1 alert line of node-3: RuntimeK8sDetails.namespace.', warn: true, id: `unread-lines:atlas-b:node-3:RuntimeK8sDetails.namespace` },
      { text: 'netatlas may have skipped part of the log of node-3 3 times: one second of it filled the 4 MiB netatlas reads at once.', warn: true, id: `skipped:atlas-b:node-3` },
    ]);
  });

  it('give one banner for each node agent that skipped part of its log', () => {
    const agents: AgentRead[] = [
      { ...ATLAS_B_AGENT, skipped: 1 },
      { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker', skipped: 2 },
      { ...ATLAS_B_AGENT, pod: 'node-agent-klmno', node: 'atlas-b-worker2' },
    ];

    expect(viewOf(atlasB([REC_0958], { agents })).banners).toStrictEqual([
      { text: 'netatlas may have skipped part of the log of atlas-b-control-plane once: one second of it filled the 4 MiB netatlas reads at once.', warn: true, id: `skipped:atlas-b:atlas-b-control-plane` },
      { text: 'netatlas may have skipped part of the log of atlas-b-worker 2 times: one second of it filled the 4 MiB netatlas reads at once.', warn: true, id: `skipped:atlas-b:atlas-b-worker` },
    ]);
  });
});

// netatlas keeps the newest 2,000 alerts of a cluster, so a list that reached the limit is not all that was raised.
describe('the banner of a cluster whose alerts were cut at the limit', () => {
  // It says what netatlas chose to keep, not something it could not read, so it is no warning.
  it.each<[string, boolean, AlertsView['banners']]>([
    ['is shown when the alerts were cut', true, [{ text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false, id: `cut:atlas-b` }]],
    ['is not shown when they were not', false, []],
  ])('%s', (_case, cut, banners) => {
    expect(viewOf(atlasB([REC_0958], {}, { cut })).banners).toStrictEqual(banners);
  });

  it('comes after the banners of what netatlas could not read', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT] }, { cut: true })).banners).toStrictEqual([
      { text: 'netatlas could not read the log of 1 of 2 node agents: the API server did not answer in 10 s.', warn: true, id: `log-not-read:atlas-b:${NOT_ANSWERING}` },
      { text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false, id: `cut:atlas-b` },
    ]);
  });

  it("is shown on a workload's Alerts tab too", () => {
    expect(alertsTab(atlasB([REC_0958, SHELL], {}, { cut: true }), REC).banners).toStrictEqual([{ text: 'netatlas keeps the newest 2,000 alerts of atlas-b, so older ones are not listed.', warn: false, id: `cut:atlas-b` }]);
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
      [{ text: 'atlas-a: Kubescape is not installed in this cluster.', warn: false, id: `not-installed:atlas-a` }],
      { before: 'Read from 1 of 1 node agents, last at ', at: '2026-12-05T09:59:30.000Z', after: '. Rules on: 2 of 3, in 1 rule binding.' },
    ]);
  });

  // A sentence that already names its cluster is not given the cluster's name a second time.
  it.each<[string, ClusterSnapshot, AlertsView['banners'][number]]>([
    ['a cluster not read yet', { ...NOTHING_KEPT, name: 'atlas-a' }, { text: "netatlas has not read the node agents' logs in atlas-a yet.", warn: false, id: `not-read:atlas-a` }],
    [
      'a cluster whose node agents could not be listed',
      { ...NOTHING_KEPT, name: 'atlas-a', alerts: { read: null, failed: { at: '2026-12-05T10:00:00.000Z', reason: NOT_ANSWERING }, since: null, alerts: [], cut: false } },
      { text: 'netatlas could not list the node agents in atlas-a: the API server did not answer in 10 s.', warn: true, id: `agents-failed:atlas-a` },
    ],
    [
      'a cluster whose alerts were cut at the limit',
      { ...atlasB([REC_0958], {}, { cut: true }), name: 'atlas-a' },
      { text: 'netatlas keeps the newest 2,000 alerts of atlas-a, so older ones are not listed.', warn: false, id: `cut:atlas-a` },
    ],
  ])('gives no prefix to the banner of %s', (_case, atlasA, banner) => {
    expect(alertsView([atlasA, atlasB([REC_0958])], NO_FILTER, true).banners).toStrictEqual([banner]);
  });

  // A banner that says netatlas could not or may not read something is a warning; a cluster's own state is not.
  it.each<[string, ClusterSnapshot, AlertsView['banners'][number]]>([
    [
      'a cluster where no node agent runs, as plain',
      { ...atlasB([], { agents: [], rules: NO_BINDING }), name: 'atlas-a' },
      { text: "atlas-a: Kubescape's node agent does not run in this cluster, so nothing detects threats here.", warn: false, id: `no-agent:atlas-a` },
    ],
    [
      'a cluster whose role refuses the log, as a warning',
      { ...atlasB([], { agents: [REFUSED_AGENT] }), name: 'atlas-a' },
      { text: "atlas-a: netatlas may not read the node agent's log here.", warn: true, id: `refused:atlas-a` },
    ],
    [
      'a cluster whose rules netatlas may not list, as a warning',
      { ...atlasB([], { rules: { kind: 'forbidden' } }), name: 'atlas-a' },
      { text: "atlas-a: netatlas's role may not list Kubescape's rules and rule bindings.", warn: true, id: `rules-not-listed:atlas-a` },
    ],
    [
      'a cluster whose rules netatlas could not list, as a warning',
      { ...atlasB([], { rules: { kind: 'failed', reason: 'the API server answered 500' } }), name: 'atlas-a' },
      { text: "atlas-a: netatlas could not list Kubescape's rules and rule bindings: the API server answered 500.", warn: true, id: `rules-not-listed:atlas-a` },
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
      atlasB(TWO_DAYS, { agents: [{ ...ATLAS_B_AGENT, unread: [{ field: 'msg', count: 1, newest: '2026-12-05T09:00:00.000Z' }] }] }),
      '1 or more',
    ],
    [
      "says there may be more while part of a node agent's log was skipped",
      atlasB(TWO_DAYS, { agents: [{ ...ATLAS_B_AGENT, skipped: 1, gaps: [{ cause: 'skip', at: '2026-12-05T09:00:00.000Z' }] }] }),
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

  // A node agent that still has lines to read, or left some unread, missed or out for their date, may hide alerts of the
  // 24 hours the cell counts, but only while what it left is dated within them. Read at 10:00, the 24 hours start at
  // 10:00 on 4 December.
  const agentWith = (change: Partial<AgentRead>) => atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, ...change }] });
  const unreadAt = (newest: string) => agentWith({ unread: [{ field: 'msg', count: 1, newest }] });
  it.each<[string, ClusterSnapshot, string, string]>([
    ['a workload with an alert, when a node agent is waiting to read more', agentWith({ waiting: true }), REC, '1 or more'],
    ['a workload with none, when a node agent is waiting to read more', agentWith({ waiting: true }), CART, '0 or more'],
    ['a workload with an alert, when no node agent is waiting', agentWith({ waiting: false }), REC, '1'],
    ['a workload with an alert, when a line it could not read is dated within the 24 hours', unreadAt('2026-12-05T09:00:00.000Z'), REC, '1 or more'],
    ['a workload with an alert, when a line it could not read is dated before the 24 hours', unreadAt('2026-12-04T09:00:00.000Z'), REC, '1'],
    ['a workload with an alert, when a line it could not read is dated exactly at the start of the 24 hours', unreadAt('2026-12-04T10:00:00.000Z'), REC, '1 or more'],
    ['a workload with an alert, when a line it could not read is dated just before the 24 hours', unreadAt('2026-12-04T09:59:59.999Z'), REC, '1'],
    ['a workload with an alert, when a part it may have missed is dated within the 24 hours', agentWith({ gaps: [{ cause: 'restarts', at: '2026-12-05T09:00:00.000Z' }] }), REC, '1 or more'],
    ['a workload with an alert, when a part it may have missed is dated before the 24 hours', agentWith({ gaps: [{ cause: 'restarts', at: '2026-12-04T09:59:59.999Z' }] }), REC, '1'],
    ['a workload with an alert, when a line it left out for its date is within the 24 hours', agentWith({ ahead: { count: 1, newest: '2026-12-05T09:59:30.000Z' } }), REC, '1 or more'],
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

// A part of a log netatlas may not have read is said once, in its own note, after the notes of lines it could not read.
describe('the notes of what a node agent may have missed, left out or not read yet', () => {
  const MISSED = 'netatlas may have missed lines of atlas-b-control-plane written before its container restarted';
  const SKIP_NOTE = 'netatlas may have skipped part of the log of atlas-b-control-plane once: one second of it filled the 4 MiB netatlas reads at once.';
  const AT = '2026-12-05T09:00:00.000Z';
  const CLOCK_BACK = (node: string) => `netatlas may have missed lines of ${node}: after its clock went back, the newest lines netatlas read did not reach back to the line it read last.`;
  const NOT_READ_YET = 'netatlas may not have read all of the log of atlas-b-control-plane: the last read of that log reached the 4 MiB netatlas reads at once.';
  /** The banners one cluster's page shows for `agent`: words and whether each warns. */
  const bannersOf = (agent: Partial<AgentRead>) => viewOf(atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, ...agent }] })).banners;
  /** The notes one cluster's page shows for `agent`, as words. */
  const notesOf = (agent: Partial<AgentRead>) => bannersOf(agent).map((b) => b.text);

  it.each<[string, Partial<AgentRead>, string]>([
    ['a container whose earlier containers are out of reach', { gaps: [{ cause: 'restarts', at: AT }] }, `${MISSED}: netatlas reads the log of only the container that ended last.`],
    [
      'a container that restarted again while the lines before the restart were read',
      { gaps: [{ cause: 'restart-during-read', at: AT }] },
      `${MISSED}: it restarted again while netatlas read the lines before the restart.`,
    ],
    [
      'a log before a restart that could not be read, with its reason',
      { gaps: [{ cause: 'previous-failed', at: AT, reason: 'the API server answered 400' }] },
      `${MISSED}: the API server answered 400.`,
    ],
    [
      'a log before a restart that was more than 4 MiB',
      { gaps: [{ cause: 'previous-cut', at: AT }] },
      `${MISSED}: the read of the container before the restart reached the 4 MiB netatlas reads at once.`,
    ],
    [
      'a pod whose answer failed after the read before a restart, with its reason',
      { gaps: [{ cause: 'pod-get-failed', at: AT, reason: 'the API server answered 500' }] },
      `${MISSED}: when netatlas asked which container runs now, the API server answered 500.`,
    ],
    ['a clock that went back', { gaps: [{ cause: 'clock-back', at: AT }] }, CLOCK_BACK('atlas-b-control-plane')],
    ['one alert line dated ahead of its clock', { ahead: { count: 1, newest: AT } }, 'netatlas left out 1 alert line of atlas-b-control-plane dated more than 5 minutes ahead of its own clock.'],
    ['two alert lines dated ahead of its clock', { ahead: { count: 2, newest: AT } }, 'netatlas left out 2 alert lines of atlas-b-control-plane dated more than 5 minutes ahead of its own clock.'],
    ['a last read that reached the limit', { waiting: true }, NOT_READ_YET],
  ])('say %s', (_case, change, sentence) => {
    expect(notesOf(change)).toStrictEqual([sentence]);
  });

  // The skip has its own note, from its count: its missed part is not a second note.
  it('say a skipped second once, by the note of its count', () => {
    expect(notesOf({ skipped: 1, gaps: [{ cause: 'skip', at: AT }] })).toStrictEqual([SKIP_NOTE]);
  });

  it('say nothing of an agent that left nothing', () => {
    expect(notesOf({})).toStrictEqual([]);
  });

  // After the notes of lines it could not read and of a skipped second, each cause in the order the sentences are written,
  // whatever order the causes were kept in. A part netatlas may have missed warns; lines it left out by its own rule, and
  // lines it reads at the next polls, do not.
  it('come after the notes of lines it could not read and of a skip, in the order of the causes, ending with the lines not read yet', () => {
    const agent: Partial<AgentRead> = {
      unread: [{ field: 'RuntimeK8sDetails.namespace', count: 2, newest: AT }],
      skipped: 1,
      gaps: [
        { cause: 'previous-cut', at: AT },
        { cause: 'restarts', at: AT },
        { cause: 'skip', at: AT },
        { cause: 'clock-back', at: AT },
        { cause: 'previous-failed', at: AT, reason: 'the API server answered 400' },
        { cause: 'restart-during-read', at: AT },
        { cause: 'pod-get-failed', at: AT, reason: 'the API server answered 500' },
      ],
      ahead: { count: 1, newest: AT },
      waiting: true,
    };

    expect(bannersOf(agent)).toStrictEqual([
      { text: 'netatlas could not read 2 alert lines of atlas-b-control-plane: RuntimeK8sDetails.namespace.', warn: true, id: `unread-lines:atlas-b:atlas-b-control-plane:RuntimeK8sDetails.namespace` },
      { text: SKIP_NOTE, warn: true, id: `skipped:atlas-b:atlas-b-control-plane` },
      { text: `${MISSED}: netatlas reads the log of only the container that ended last.`, warn: true, id: `missed-restarts:atlas-b:atlas-b-control-plane` },
      { text: `${MISSED}: it restarted again while netatlas read the lines before the restart.`, warn: true, id: `missed-restart-during-read:atlas-b:atlas-b-control-plane` },
      { text: `${MISSED}: when netatlas asked which container runs now, the API server answered 500.`, warn: true, id: `missed-pod-get-failed:atlas-b:atlas-b-control-plane` },
      { text: `${MISSED}: the API server answered 400.`, warn: true, id: `missed-previous-failed:atlas-b:atlas-b-control-plane` },
      { text: `${MISSED}: the read of the container before the restart reached the 4 MiB netatlas reads at once.`, warn: true, id: `missed-previous-cut:atlas-b:atlas-b-control-plane` },
      { text: CLOCK_BACK('atlas-b-control-plane'), warn: true, id: `missed-clock-back:atlas-b:atlas-b-control-plane` },
      { text: 'netatlas left out 1 alert line of atlas-b-control-plane dated more than 5 minutes ahead of its own clock.', warn: false, id: `ahead:atlas-b:atlas-b-control-plane` },
      { text: NOT_READ_YET, warn: false, id: `waiting:atlas-b:atlas-b-control-plane` },
    ]);
  });

  // Each kind of note is written for every node agent before the next kind: the notes of one kind sit together.
  it('come kind by kind, each kind for every node agent in turn', () => {
    const s = atlasB([REC_0958], {
      agents: [
        { ...ATLAS_B_AGENT, gaps: [{ cause: 'clock-back', at: AT }], waiting: true },
        { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker', gaps: [{ cause: 'clock-back', at: AT }] },
      ],
    });

    expect(viewOf(s).banners.map((b) => b.text)).toStrictEqual([CLOCK_BACK('atlas-b-control-plane'), CLOCK_BACK('atlas-b-worker'), NOT_READ_YET]);
  });

  // A node whose pod is gone keeps what its log could not give for as long as it counts: its notes follow those of the
  // node agents that run, kind by kind.
  it('say the missed parts of a node whose pod is gone, after those of the node agents', () => {
    const gone = { node: 'atlas-b-worker', unread: [], skipped: 0, gaps: [{ cause: 'clock-back', at: AT }], ahead: null } as const;
    const s = atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, gaps: [{ cause: 'clock-back', at: AT }] }], gone: [gone] });

    expect(viewOf(s).banners.map((b) => [b.text, b.id])).toStrictEqual([
      [CLOCK_BACK('atlas-b-control-plane'), 'missed-clock-back:atlas-b:atlas-b-control-plane'],
      [CLOCK_BACK('atlas-b-worker'), 'missed-clock-back:atlas-b:atlas-b-worker'],
    ]);
  });

  // A restart seen on a pod that names no ended container: the reason is the one the poll keeps.
  it('say the reason when the pod does not name the container that ran before', () => {
    const gap = { cause: 'previous-failed', at: AT, reason: 'the pod does not name the container that ran before' } as const;

    expect(bannersOf({ gaps: [gap] })).toStrictEqual([{ text: `${MISSED}: the pod does not name the container that ran before.`, warn: true, id: `missed-previous-failed:atlas-b:atlas-b-control-plane` }]);
  });

  // The note does not name its cluster, so with every cluster the page puts the cluster's name before it.
  it('are prefixed with the cluster when every cluster is shown', () => {
    const s = atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, waiting: true }] });

    expect(alertsView([s], NO_FILTER, true).banners.map((b) => b.text)).toStrictEqual([`atlas-b: ${NOT_READ_YET}`]);
  });
});

// The cells of every workload of a cluster are asked in one poll's page: the counts and whether they may be short are
// worked out once, and the same answer comes back each time.
describe("a cluster's alerts of the 24 hours, worked out once per poll", () => {
  it('holds the counts by workload and whether they may be short, and is the same object each time it is asked', () => {
    const s = atlasB([REC_0958]);

    expect([alertsDay(s) === alertsDay(s), alertsDay(s)]).toStrictEqual([true, { counts: new Map([[REC, 1]]), more: false }]);
  });

  it('says the counts may be short while a node agent is waiting to read more', () => {
    expect(alertsDay(atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, waiting: true }] }))).toStrictEqual({ counts: new Map([[REC, 1]]), more: true });
  });

  // What a gone node's log could not give may hide an alert of the day, as a running node's may.
  it.each<[string, string, boolean]>([
    ['a gone node has a missed part within the 24 hours', '2026-12-05T09:00:00.000Z', true],
    ['not once that part is older', '2026-12-04T09:59:59.999Z', false],
  ])('says the counts may be short: %s', (_case, at, more) => {
    const gone = { node: 'atlas-b-worker', unread: [], skipped: 0, gaps: [{ cause: 'clock-back', at }], ahead: null } as const;

    expect(alertsDay(atlasB([REC_0958], { gone: [gone] }))?.more).toBe(more);
  });

  it('says the counts may be short while the newest poll could not list the node agents', () => {
    expect(alertsDay(atlasB([REC_0958], {}, { failed: { at: '2026-12-05T10:00:30.000Z', reason: NOT_ANSWERING } }))?.more).toBe(true);
  });

  it('says the counts may be short when alerts dropped at the limit may fall within the 24 hours', () => {
    expect(alertsDay(atlasB([REC_0958], {}, { cut: true }))?.more).toBe(true);
  });

  it('has nothing for a cluster whose node agents were never listed', () => {
    expect(alertsDay(NOTHING_KEPT)).toBe(null);
  });

  // The workloads come from the cluster's resources, which a poll may change while the kept alerts stay the same object.
  it('is worked out again when the same alerts meet other resources', () => {
    const s = atlasB([REC_0958]);
    // The poll after the recommender's pods went away: the alerts kept are the same, the workload is not in the cluster.
    const elsewhere: ClusterSnapshot = { ...s, resources: { ...ALERTS_SHOP, pods: ALERTS_SHOP.pods.filter((p) => p.workload.name !== 'recommender') } };

    expect([alertsDay(s)?.counts, alertsDay(elsewhere)?.counts, alertsDay(s)?.counts]).toStrictEqual([new Map([[REC, 1]]), new Map(), new Map([[REC, 1]])]);
  });
});

// With alerts kept the refused state is a note above the table, which has no room for the commands that grant the log
// again: the page draws them under the note, for the one cluster whose commands they are.
describe('whether the page draws the commands that grant a refused log again', () => {
  const REFUSED_WITH_ALERTS = atlasB([REC_0958], { agents: [REFUSED_AGENT] });

  it("is so on one cluster's page that keeps alerts while every node agent refused its log, and the note says it", () => {
    const v = viewOf(REFUSED_WITH_ALERTS);

    expect([v.state, v.refused, v.banners[0]?.text]).toStrictEqual([{ kind: 'table' }, true, STATE_WORDS.refused]);
  });

  it("is so on a workload's Alerts tab of that cluster", () => {
    expect(alertsTab(REFUSED_WITH_ALERTS, REC).refused).toBe(true);
  });

  // Each note of All clusters names its cluster, and the commands are of one cluster.
  it('is not so under All clusters', () => {
    expect(alertsView([REFUSED_WITH_ALERTS], NO_FILTER, true).refused).toBe(false);
  });

  it('is not so when the node agents were read', () => {
    expect(viewOf(atlasB([REC_0958])).refused).toBe(false);
  });

  it('is not so while one node agent was read and another refused, which is no refused state', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [REFUSED_AGENT, { ...ATLAS_B_AGENT, pod: 'node-agent-fghij', node: 'atlas-b-worker' }] })).refused).toBe(false);
  });

  // With no alert kept the refused state replaces the table and draws its own commands.
  it('is not so when no alert is kept, the refused state drawing its commands itself', () => {
    const v = viewOf(atlasB([], { agents: [REFUSED_AGENT] }));

    expect([v.state, v.refused]).toStrictEqual([{ kind: 'refused' }, false]);
  });
});

// A note is known by what it is about and where, so a count in its words that changes is the same note: the page does not
// speak it again. The id is its kind, its cluster, then the node (or the field or reason) where one note is not enough.
describe('the id of each note', () => {
  const AT = '2026-12-05T09:00:00.000Z';
  const SKIPPED_OF = (node: string, skipped: number): AgentRead => ({ ...ATLAS_B_AGENT, node, skipped });
  const idsOf = (v: AlertsView): string[] => v.banners.map((b) => b.id);
  const agentIds = (agent: Partial<AgentRead>): string[] => idsOf(viewOf(atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, ...agent }] })));

  it.each<[string, ClusterSnapshot, string]>([
    ['the log refused, with alerts kept', atlasB([REC_0958], { agents: [REFUSED_AGENT] }), 'refused:atlas-b'],
    ['no rule binding, with alerts kept', atlasB([REC_0958], { rules: NO_BINDING }), 'no-binding:atlas-b'],
    ['no node agent, with alerts kept', atlasB([REC_0958], { agents: [], rules: NO_BINDING }), 'no-agent:atlas-b'],
    ['Kubescape not installed, with alerts kept', atlasB([REC_0958], { agents: [], rules: NOT_SERVED }), 'not-installed:atlas-b'],
    ['a cluster not read yet', { ...NOTHING_KEPT, alerts: undefined }, 'not-read:atlas-b'],
  ])('%s', (_case, s, id) => {
    expect(idsOf(alertsView([s], NO_FILTER, true))).toStrictEqual([id]);
  });

  it('the node agents of a cluster that could not be listed', () => {
    const s: ClusterSnapshot = { ...NOTHING_KEPT, alerts: { read: null, failed: { at: '2026-12-05T10:00:00.000Z', reason: NOT_ANSWERING }, since: null, alerts: [], cut: false } };
    expect(idsOf(viewOf(s))).toStrictEqual(['agents-failed:atlas-b']);
  });

  it('the rules that could not be listed, shown with every cluster', () => {
    expect(idsOf(alertsView([atlasB([REC_0958], { rules: { kind: 'forbidden' } })], NO_FILTER, true))).toStrictEqual(['rules-not-listed:atlas-b']);
  });

  it('a cluster whose alerts were cut', () => {
    expect(idsOf(viewOf(atlasB([REC_0958], {}, { cut: true })))).toStrictEqual(['cut:atlas-b']);
  });

  // One note for each reason, whatever the count of node agents it counts.
  it('the log of node agents that could not be read, by reason', () => {
    expect(idsOf(viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, FAILED_AGENT, REFUSED_AGENT] })))).toStrictEqual([
      `log-not-read:atlas-b:${NOT_ANSWERING}`,
      "log-not-read:atlas-b:netatlas's role may not read its log",
    ]);
  });

  it.each<[string, Partial<AgentRead>, string[]]>([
    ['lines it could not read, by field', { unread: [{ field: 'RuntimeK8sDetails.namespace', count: 2, newest: AT }] }, ['unread-lines:atlas-b:atlas-b-control-plane:RuntimeK8sDetails.namespace']],
    ['a skipped second', { skipped: 3 }, ['skipped:atlas-b:atlas-b-control-plane']],
    ['a container that restarted more than once', { gaps: [{ cause: 'restarts', at: AT }] }, ['missed-restarts:atlas-b:atlas-b-control-plane']],
    ['a restart during the read', { gaps: [{ cause: 'restart-during-read', at: AT }] }, ['missed-restart-during-read:atlas-b:atlas-b-control-plane']],
    ['a log before a restart that could not be read', { gaps: [{ cause: 'previous-failed', at: AT, reason: 'the API server answered 400' }] }, ['missed-previous-failed:atlas-b:atlas-b-control-plane']],
    ['a log before a restart that was too large', { gaps: [{ cause: 'previous-cut', at: AT }] }, ['missed-previous-cut:atlas-b:atlas-b-control-plane']],
    ['a pod GET that failed', { gaps: [{ cause: 'pod-get-failed', at: AT, reason: 'the API server answered 500' }] }, ['missed-pod-get-failed:atlas-b:atlas-b-control-plane']],
    ['a clock that went back', { gaps: [{ cause: 'clock-back', at: AT }] }, ['missed-clock-back:atlas-b:atlas-b-control-plane']],
    ['lines dated ahead', { ahead: { count: 2, newest: AT } }, ['ahead:atlas-b:atlas-b-control-plane']],
    ['lines not read yet', { waiting: true }, ['waiting:atlas-b:atlas-b-control-plane']],
  ])('%s', (_case, agent, ids) => {
    expect(agentIds(agent)).toStrictEqual(ids);
  });

  // The count is in the words only, so a count that changes between two polls is one id.
  it.each<[string, (n: number) => Partial<AgentRead>, string]>([
    ['lines it could not read', (n) => ({ unread: [{ field: 'RuntimeK8sDetails.namespace', count: n, newest: AT }] }), 'unread-lines:atlas-b:atlas-b-control-plane:RuntimeK8sDetails.namespace'],
    ['a skipped second', (n) => ({ skipped: n }), 'skipped:atlas-b:atlas-b-control-plane'],
    ['lines dated ahead', (n) => ({ ahead: { count: n, newest: AT } }), 'ahead:atlas-b:atlas-b-control-plane'],
  ])('keeps the id of %s when its count changes', (_case, agentWith, id) => {
    expect([agentIds(agentWith(1)), agentIds(agentWith(7))]).toStrictEqual([[id], [id]]);
  });

  // Two node agents give two notes, and two clusters with the same node name give two ids.
  it('tells the node agents of one cluster apart', () => {
    expect(idsOf(viewOf(atlasB([REC_0958], { agents: [SKIPPED_OF('node-1', 1), SKIPPED_OF('node-2', 1)] })))).toStrictEqual(['skipped:atlas-b:node-1', 'skipped:atlas-b:node-2']);
  });

  it('tells the clusters of one page apart, though a node has the same name in both', () => {
    const atlasA: ClusterSnapshot = { ...atlasB([REC_0958], { agents: [SKIPPED_OF('node-1', 1)] }), name: 'atlas-a' };
    expect(idsOf(alertsView([atlasA, atlasB([REC_0958], { agents: [SKIPPED_OF('node-1', 1)] })], NO_FILTER, true))).toStrictEqual(['skipped:atlas-a:node-1', 'skipped:atlas-b:node-1']);
  });

  // The cluster's name prefix on the words of All clusters is not part of what the note is.
  it('is the same on a page of one cluster and on All clusters', () => {
    const s = atlasB([REC_0958], { agents: [SKIPPED_OF('node-1', 1)] });
    expect([idsOf(viewOf(s)), idsOf(alertsView([s], NO_FILTER, true))]).toStrictEqual([['skipped:atlas-b:node-1'], ['skipped:atlas-b:node-1']]);
  });

  it("is the same on a workload's Alerts tab", () => {
    expect(idsOf(alertsTab(atlasB([REC_0958], { agents: [SKIPPED_OF('node-1', 1)] }), REC))).toStrictEqual(['skipped:atlas-b:node-1']);
  });
});

// The counts of a page are short only where something may hide an alert of the 24 hours before the last read. A cluster
// without Kubescape, without a node agent or without a rule binding holds no alert that could be missing.
describe('whether the alerts listed may be more', () => {
  const READ_AT = '2026-12-05T10:00:00.000Z';
  const SINCE_ONE_DAY = (ms: number): string => new Date(Date.parse(READ_AT) - 24 * 60 * 60 * 1000 + ms).toISOString();
  const moreOf = (agent: Partial<AgentRead>): boolean => viewOf(atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, ...agent }] })).more;
  const ATLAS_A_WITHOUT = (rules: AlertsRead['rules'], agents: AgentRead[]): ClusterSnapshot => ({ ...atlasB([], { agents, rules }), name: 'atlas-a' });

  it.each<[string, ClusterSnapshot]>([
    ['a cluster with no Kubescape', ATLAS_A_WITHOUT(NOT_SERVED, [])],
    ['a cluster with no node agent', ATLAS_A_WITHOUT(NO_BINDING, [])],
    ['a cluster with no rule binding', ATLAS_A_WITHOUT(NO_BINDING, [ATLAS_B_AGENT])],
  ])('is not so with %s beside a cluster read in full, on All clusters', (_case, atlasA) => {
    expect(alertsView([atlasA, atlasB([REC_0958])], NO_FILTER, true).more).toBe(false);
  });

  it.each<[string, ClusterSnapshot]>([
    ['no Kubescape', atlasB([REC_0958], { agents: [], rules: NOT_SERVED })],
    ['no node agent', atlasB([REC_0958], { agents: [], rules: NO_BINDING })],
    ['no rule binding', atlasB([REC_0958], { rules: NO_BINDING })],
  ])("is not so on one cluster's page with %s, though a note says so", (_case, s) => {
    expect([viewOf(s).banners.length, viewOf(s).more]).toStrictEqual([1, false]);
  });

  it('is not so for a cluster read in full', () => {
    expect(viewOf(atlasB([REC_0958])).more).toBe(false);
  });

  it.each<[string, Partial<AgentRead>]>([
    ['a line it could not read', { unread: [{ field: 'RuntimeK8sDetails.namespace', count: 1, newest: SINCE_ONE_DAY(1000) }] }],
    ['a part it may have missed', { gaps: [{ cause: 'clock-back', at: SINCE_ONE_DAY(1000) }] }],
    ['a line dated ahead', { ahead: { count: 1, newest: SINCE_ONE_DAY(1000) } }],
    ['a log it has not read yet', { waiting: true }],
    ['a node agent that answered with a failure', { read: { state: 'failed', reason: NOT_ANSWERING } }],
    ['a node agent whose log it may not read', { read: { state: 'refused' } }],
  ])('is so with %s within the 24 hours', (_case, agent) => {
    expect(moreOf(agent)).toBe(true);
  });

  // The 24 hours start at the read's time less 24 hours, and a time at that start counts.
  it.each<[string, number, boolean]>([
    ['a time exactly 24 hours before the read', 0, true],
    ['a time 1 ms before the 24 hours', -1, false],
  ])('%s', (_case, offset, expected) => {
    expect(moreOf({ unread: [{ field: 'RuntimeK8sDetails.namespace', count: 1, newest: SINCE_ONE_DAY(offset) }] })).toBe(expected);
  });

  // A refused or failed agent hides alerts of the 24 hours whatever it once wrote.
  it('is so with one node agent read and another refused', () => {
    expect(viewOf(atlasB([REC_0958], { agents: [ATLAS_B_AGENT, REFUSED_AGENT] })).more).toBe(true);
  });

  // netatlas keeps the newest 2,000 alerts, so a cluster that dropped some holds more than the page lists.
  it('is so for a cluster whose alerts were cut at the limit', () => {
    expect(viewOf(atlasB([REC_0958], {}, { cut: true })).more).toBe(true);
  });

  it('is so while a cluster is not read yet', () => {
    expect(viewOf({ ...NOTHING_KEPT, alerts: undefined }).more).toBe(true);
  });

  it('is so while the node agents of a cluster could not be listed', () => {
    const listed = atlasB([REC_0958]);
    const s: ClusterSnapshot = { ...listed, alerts: { read: listed.alerts?.read ?? null, failed: { at: READ_AT, reason: NOT_ANSWERING }, since: '2026-12-05T09:00:00.000Z', alerts: [REC_0958], cut: false } };
    expect(viewOf(s).more).toBe(true);
  });

  it('is so on All clusters when one cluster may have hidden an alert, whatever the others are', () => {
    const atlasA: ClusterSnapshot = { ...atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, waiting: true }] }), name: 'atlas-a' };
    expect(alertsView([atlasB([REC_0958]), atlasA], NO_FILTER, true).more).toBe(true);
  });

  it("is so on a workload's Alerts tab of a cluster that may have hidden an alert", () => {
    expect(alertsTab(atlasB([REC_0958], { agents: [{ ...ATLAS_B_AGENT, waiting: true }] }), REC).more).toBe(true);
  });
});
