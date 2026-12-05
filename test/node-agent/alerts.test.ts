import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { readAlertLine, type Alert } from '@/model/alerts';
import type { AlertsPoll } from '@/model/alerts-status';
import { alertsSource } from '@/server/sources/alerts';
import type { KubeTextGet } from '@/server/sources/kube-get';
import { AGENT_CLUSTER, given, readerGet, readerText } from './cluster';

// The alert the real node agent raises in the cluster that scripts/e2e/node-agent.sh starts, read by netatlas's own poll
// of the node agents' logs, logged in as the reader. The battery's stand-in writes recorded lines; this holds the format
// of the line the node agent writes today. The script runs cp in alerts / shell once shell's profile has ended, right
// before these tests: a process the node agent did not learn, which the default rule R0001 reports.

/** Between two polls: the poll reads only the lines after the last one it read, so a short interval costs little. */
const EVERY = 10_000;
/** How long the node agent may take to write the alert after cp ran. */
const ALERT_WAIT = 180_000;

/** An ISO time to the millisecond, as netatlas keeps an alert's time. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** shell's alert among those read: the only part of the run netatlas's poll is asked about. */
const shellAlert = (polls: readonly AlertsPoll[]): Alert | undefined =>
  polls.flatMap((p) => (p.kind === 'read' ? p.alerts : [])).find((a) => a.ruleId === 'R0001' && a.namespace === 'alerts' && a.pod.startsWith('shell-'));

it("netatlas reads, as the reader, the alert the node agent raised for a process it did not learn, with Kubescape's default rules and binding", { timeout: ALERT_WAIT + 60_000 }, async () => {
  const records = given('RECORDS');
  // Each answer of the log is kept, so the run's folder holds the alert lines as the node agent wrote them, for a person
  // to read beside what netatlas made of them.
  const answers: string[] = [];
  const text = readerText();
  const recording: KubeTextGet = {
    async get(path, signal) {
      const answer = await text.get(path, signal);
      if (answer.type === 'text') answers.push(answer.text);
      return answer;
    },
  };
  const polls: AlertsPoll[] = [];
  const logged: string[] = [];
  const source = alertsSource(AGENT_CLUSTER, readerGet(), recording, { namespace: 'kubescape', every: EVERY, log: (line) => logged.push(line) });
  await source.start({
    update: (u) => {
      if (u.kind === 'alerts') polls.push(u.poll);
    },
    lost: () => {},
  });
  try {
    await vi.waitFor(
      () => {
        if (shellAlert(polls) === undefined) throw new Error(`no alert of alerts / shell in ${polls.length} polls`);
      },
      { timeout: ALERT_WAIT, interval: 1_000 },
    );
  } finally {
    await source.stop();
    // Each line without the kubelet's time before it; a line a later read gave again is written once.
    const lines = new Set(answers.flatMap((answer) => answer.split('\n')).map((line) => line.slice(line.indexOf(' ') + 1)));
    mkdirSync(records, { recursive: true });
    writeFileSync(join(records, 'node-agent-alerts.log'), [...lines].filter((line) => readAlertLine(line).kind === 'alert').join('\n'));
  }

  const last = polls.findLast((p) => p.kind === 'read');
  expect({
    alert: shellAlert(polls),
    agents: last?.kind === 'read' ? last.agents.map((a) => ({ node: a.node, read: a.read })) : last,
    rules: last?.kind === 'read' && last.rules.kind === 'read' ? { served: last.rules.served, rules: last.rules.rules.length, bindings: last.rules.bindings.map((b) => b.name) } : last?.kind === 'read' ? last.rules : last,
    logged,
  }).toStrictEqual({
    // The pod's name, the process's id and the time are the only parts a run changes.
    alert: {
      ruleId: 'R0001',
      ruleName: 'Unexpected process launched',
      severity: 1,
      at: expect.stringMatching(ISO_TIME),
      namespace: 'alerts',
      pod: expect.stringMatching(/^shell-/),
      container: 'shell',
      workload: { namespace: 'alerts', kind: 'Deployment', name: 'shell' },
      message: expect.stringMatching(/^Unexpected process launched: cp with PID \d+$/),
      process: '/bin/cp /bin/busybox /dev/shm/echo',
      node: 'netatlas-agent-control-plane',
    },
    // One node, so one node agent, whose log the reader may read.
    agents: [{ node: 'netatlas-agent-control-plane', read: { state: 'read' } }],
    // Kubescape's chart 1.42.0 writes 34 rules in its default Rules object, and one binding.
    rules: { served: true, rules: 34, bindings: ['all-rules-all-pods'] },
    // The poll logs only what it could not read.
    logged: [],
  });
});
