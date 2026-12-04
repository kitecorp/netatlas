import { expect, test } from '@playwright/test';

// A workload's findings moved to the Findings tab of its own page. A link or bookmark to the old address still leads
// there, with its search kept, so Has a fix stays chosen. The answer is a 308, which a browser follows with the same
// method, and its Location is a path alone, so no host the request named is written back into it. The server answers
// before it reads any cluster, so this server, which reads no cluster named atlas-b, gives the same answer as one that
// does. These requests carry the session the sign-in setup saved: without one, the route answers 401 (every-route.spec.ts).

for (const [name, path, location] of [
  ['with its search', '/findings/atlas-b/shop/Deployment/recommender?fixed=1', '/workloads/atlas-b/shop/Deployment/recommender/findings?fixed=1'],
  ['without a search', '/findings/atlas-b/shop/Deployment/recommender', '/workloads/atlas-b/shop/Deployment/recommender/findings'],
] as const) {
  test(`the old address of a workload's findings leads to its Findings tab, ${name}`, async ({ request }) => {
    const answer = await request.get(path, { maxRedirects: 0 });
    expect([answer.status(), answer.headers().location]).toStrictEqual([308, location]);
  });
}
