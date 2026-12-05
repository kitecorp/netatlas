/**
 * What changed in this release, word for word, in the order Chart.yaml's artifacthub.io/changes lists it: Artifact Hub
 * shows the list for the version, and scripts/release-github.sh sends it as the GitHub release's notes. Two rows read
 * it, each through the reader it tests: chart.test.ts parses the annotation as YAML, github-release.test.ts runs the
 * script on the repository's Chart.yaml. Written once here, so the next release changes one list.
 */
export const CHANGES = [
  "Access is a page of its own under Security: who may do what in a cluster, read from its Roles, ClusterRoles, RoleBindings and ClusterRoleBindings and checked against Krane's risk rules, which netatlas evaluates in its own code, with an overview, the findings, a tree, what each namespace, subject or role reaches, and every rule",
  "Workloads has a Runs as column, and a workload's page has a Runs as card and an Access tab",
  "Custom rules and an allow list in Krane's formats, through the chart values krane.customRules and krane.allowList",
  'The reader role also gets, lists and watches Roles, ClusterRoles, RoleBindings and ClusterRoleBindings: upgrading the chart grants them, an access release must be upgraded, and a cluster added on the page must be set up again',
  "Runtime detection is on where the chart installs Kubescape, with Kubescape's default rules, so the Alerts page lists what the node agent detects: an upgrade turns it on for such an install, and kubescape-operator.capabilities.runtimeDetection: disable with kubescape-operator.alertCRD.installDefault: false keeps it off",
];
