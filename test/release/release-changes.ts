/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  'login.type proxy signs each person in through oauth2-proxy, which the chart runs beside netatlas in its pod, and the log names who did what',
  "login.proxy.writers names the people who may apply with netatlas's account and add, set up again or remove a cluster; everyone else applies with their own token",
  'The token netatlas keeps for each cluster added on the page lasts at most a day, and netatlas renews it at least every hour',
  "Access mode makes no token Secret: add the cluster on the page with a 10-minute token of netatlas's account, and access.writer=true lets netatlas apply there",
  'A clusters entry with clusters[].login.type added takes its token from the page, so a cluster netatlas renews can still show its traffic',
  'With Kubescape on, its two accounts still read every Secret by default: a measurement found that turning this off ends the configuration scan of Secrets and leaves two controls with incomplete coverage, and docs/kubescape.md gives the switch',
  "A workload restricted only by its waypoint's policies shows as open except through its waypoint, and netatlas now reads Services, Gateways and GatewayClasses",
  "Calls through a waypoint are judged in two steps, the waypoint's policies and then the callee's, as Istio enforces them",
  'Upgrading from 0.5: upgrade each access release, then set up each cluster added on the page again',
];
