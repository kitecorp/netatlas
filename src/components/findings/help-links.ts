// The sections of netatlas's docs the app links, each written whole, with its fragment, so scripts/check-site.sh finds
// every one under src/ and fails the site's build when its page or its heading is gone.

/** Install Kubescape with the values netatlas needs. */
export const INSTALL_KUBESCAPE = 'https://kitecorp.github.io/netatlas/docs/findings.html#install-kubescape';
/** Apply the read rule for Kubescape's results again, for each way a cluster logs in. */
export const GRANT_THE_ACCESS_AGAIN = 'https://kitecorp.github.io/netatlas/docs/findings.html#grant-the-access-again';
/** What each state means when netatlas may not read, or cannot reach, Kubescape's results. */
export const WHEN_KUBESCAPE_CANNOT_BE_READ = 'https://kitecorp.github.io/netatlas/docs/findings.html#when-kubescape-cannot-be-read';
/** Why a side shows no counts. */
export const WHY_A_SIDE_HAS_NO_RESULTS = 'https://kitecorp.github.io/netatlas/docs/findings.html#why-a-side-has-no-results';
