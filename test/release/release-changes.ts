/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  "In a cluster that runs Cilium, netatlas reads CiliumNetworkPolicies, CiliumClusterwideNetworkPolicies and Cilium's settings, and judges them with NetworkPolicies the way Cilium does",
  'The Policy map draws what a Cilium policy allows as lines of their own, and says cannot tell where a rule netatlas does not evaluate decides a call',
  'The kinds of line are one Lines dropdown, which lists only the kinds the cluster can have',
  "The workload's panel, the policy list, the Overview, what would change, Traffic and Outbound name Cilium policies, and each Cilium policy has a page of its own",
];
