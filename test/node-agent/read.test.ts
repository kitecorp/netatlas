import { expect, it } from 'vitest';
import { firstConnectionsPoll } from './cluster';

// netatlas's own Kubescape source, reading the connections the real node agent saw in the cluster that
// scripts/e2e/node-agent.sh starts, logged in as the reader. The script runs it only after every profile has ended.

it("the source's connections poll reads every container of client", async () => {
  const poll = await firstConnectionsPoll();
  // The size and time of the list, for the pull request: how much a poll of a cluster this size reads.
  if (poll?.kind === 'read') console.log(`profiles list: ${poll.data.read.bytes} bytes, ${poll.data.read.ms} ms`);
  const client = poll?.kind === 'read' ? poll.data.profiles.filter((p) => p.subject.namespace === 'traffic' && p.subject.name === 'client').map((p) => p.container) : poll;

  // e2e/node-agent/workloads.yaml gives client these four containers; the profiles come sorted by container.
  expect([poll?.kind, client]).toStrictEqual(['read', ['outside-http', 'outside-tcp', 'recommender', 'to-server']]);
});
