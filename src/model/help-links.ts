// The sections of netatlas's docs the app links, each written whole, with its fragment, so scripts/check-site.sh finds
// every one under src/ and fails the site's build when its page or its heading is gone. They live in the model, which
// imports nothing from the views, because the model's notes name them as well as the views do.

/** Install Kubescape with the values netatlas needs. */
export const INSTALL_KUBESCAPE = 'https://netatlas.dev/docs/findings.html#install-kubescape';
/** Apply the read rule for Kubescape's results again, for each way a cluster logs in. */
export const GRANT_THE_ACCESS_AGAIN = 'https://netatlas.dev/docs/findings.html#grant-the-access-again';
/** What each state means when netatlas may not read, or cannot reach, Kubescape's results. */
export const WHEN_KUBESCAPE_CANNOT_BE_READ = 'https://netatlas.dev/docs/findings.html#when-kubescape-cannot-be-read';
/** Why a side shows no counts. */
export const WHY_A_SIDE_HAS_NO_RESULTS = 'https://netatlas.dev/docs/findings.html#why-a-side-has-no-results';
/** Kubescape through netatlas's chart, for a cluster without it. */
export const KUBESCAPE_PAGE = 'https://netatlas.dev/docs/kubescape.html';
/** What Kubescape's node agent needs from a node to record its containers' connections. */
export const NODE_AGENT_NEEDS = 'https://netatlas.dev/docs/kubescape.html#what-the-node-agent-needs-from-each-node';
/** The connections Kubescape saw: the Policy map's line, its looks, and the panel's section. */
export const CONNECTIONS_PAGE = 'https://netatlas.dev/docs/connections.html';
/** Moving a cluster that the Terraform example of 0.3.1 or earlier set up to the chart's reader mode. */
export const EKS_EARLIER_EXAMPLE = 'https://netatlas.dev/docs/eks.html#a-cluster-set-up-with-an-earlier-example';
