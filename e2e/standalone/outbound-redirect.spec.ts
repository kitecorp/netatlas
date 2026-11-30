import { expect, test } from '@playwright/test';

// Outbound is now the last part of the Traffic page, so a link or bookmark to an old Outbound address still opens it,
// with its search, at that part. The address is checked as the server answers it, before a browser follows it: the
// Location is relative, so no host the request names can end up in it. A cluster the registry does not know redirects
// too; the Traffic page then answers 404, as the old address did.
test("the old Outbound addresses answer 308 to the Traffic page's Outbound part", async ({ request }) => {
  const read = async (path: string) => {
    const answer = await request.get(path, { maxRedirects: 0 });
    return [answer.status(), answer.headers().location];
  };
  expect([await read('/outbound/atlas-b?q=outside-http'), await read('/outbound')]).toStrictEqual([
    [308, '/traffic/atlas-b?q=outside-http#outbound'],
    [308, '/traffic#outbound'],
  ]);
});
