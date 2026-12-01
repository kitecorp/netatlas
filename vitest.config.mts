import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The same `@/*` alias tsconfig.json maps, so tests import modules by the names the code uses.
const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      // The code, and test/ci, which reads the workflows: CI's first job runs this project on every pull request.
      { resolve: { alias }, test: { name: 'unit', include: ['src/**/*.test.ts', 'test/ci/**/*.test.ts'], environment: 'node' } },
      // What the release publishes: the chart, and the release's own checks.
      { resolve: { alias }, test: { name: 'package', include: ['test/chart/**/*.test.ts', 'test/release/**/*.test.ts'], environment: 'node' } },
      // The chart's checks that only a cluster can answer, against the kind battery that scripts/e2e/ starts: its own
      // project, so that npm test and npm run test:package need no cluster. Each test runs helm against a server and
      // waits for a CRD's deletion, which takes longer than Vitest's 5 seconds.
      { resolve: { alias }, test: { name: 'kind-chart', include: ['test/kind-chart/**/*.test.ts'], environment: 'node', testTimeout: 180_000 } },
      // A second release installed in atlas-a as a person installs it, with no password given, and upgraded: its own
      // project for the reason kind-chart has one, run after the kind journeys, since it installs the battery's image.
      // A test waits for helm --wait or for a pod's answer, which takes longer than Vitest's 5 seconds.
      { resolve: { alias }, test: { name: 'kind-login', include: ['test/kind-login/**/*.test.ts'], environment: 'node', testTimeout: 180_000 } },
      // What netatlas relies on in the records of Kubescape's real node agent, which needs fanotify's permission events
      // from the node's kernel, so it runs in CI's node-agent job and not on a Mac: scripts/e2e/node-agent.sh starts the
      // cluster netatlas-agent and runs this project in it. A test mints a token with kubectl and may GET every profile
      // of two namespaces through storage's aggregated API, which takes longer than Vitest's 5 seconds.
      { resolve: { alias }, test: { name: 'node-agent', include: ['test/node-agent/**/*.test.ts'], environment: 'node', testTimeout: 120_000 } },
      // What scripts/build-site.sh refuses to build, built from changed copies of the repository by Hugo in docker: its
      // own project, run in CI's site job, which builds the site with docker, so that npm test and npm run test:package
      // need no docker. A test copies the repository and builds the site, which takes longer than Vitest's 5 seconds.
      { resolve: { alias }, test: { name: 'site-build', include: ['test/site-build/**/*.test.ts'], environment: 'node', testTimeout: 120_000 } },
    ],
  },
});
