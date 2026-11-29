import { expect, test, type Page } from '@playwright/test';

// The built site at a phone's width and a laptop's, in light and in dark: the landing page and a docs page.
// pictures lists, in page order, the picture every <img> shows: the path of the file under docs/screenshots/ it is made
// from, in the format the browser was given. The build writes each picture in several widths, named <name>_hu_<hash>,
// and the browser picks one. The hero shows the demo video, which is not an <img>.
const pages = [
  {
    name: 'the home page',
    path: '/',
    pictures: [
      '/docs/screenshots/overview.webp',
      '/docs/screenshots/map.webp',
      '/docs/screenshots/traffic.webp',
      '/docs/screenshots/outbound.webp',
      '/docs/screenshots/findings.webp',
    ],
  },
  { name: 'docs/install.html', path: '/docs/install.html', pictures: [] },
];
// The docs pages the footer of every page lists, in the order of the README's Documentation list, each by its name
// there.
const docs = [
  { path: '/docs/install.html', name: 'Install' },
  { path: '/docs/clusters.html', name: 'Clusters' },
  { path: '/docs/eks.html', name: 'EKS' },
  { path: '/docs/policy-map.html', name: 'Policy map' },
  { path: '/docs/open-workloads.html', name: 'Open workloads' },
  { path: '/docs/istio-authorization-policies.html', name: 'Istio AuthorizationPolicies' },
  { path: '/docs/mesh-egress.html', name: 'Egress the mesh needs' },
  { path: '/docs/editing.html', name: 'Editing and Apply' },
  { path: '/docs/traffic.html', name: 'Traffic' },
  { path: '/docs/outbound.html', name: 'Outbound' },
  { path: '/docs/findings.html', name: 'Findings' },
  { path: '/docs/todo.html', name: 'What netatlas does not do yet' },
];
// Each width the site is opened at, with the most the home page's pictures may weigh together there, in bytes, as
// Chromium fetches them at a device pixel ratio of 1.
const widths = [
  { width: 375, budget: 250_000 },
  { width: 1280, budget: 500_000 },
];

/** The hero's demo video: the whole walk npm run demo records, which docs/demo/ holds. */
const heroVideo = (page: Page) => page.getByRole('region', { name: /^See what can reach what/ }).locator('video');

/** The length of the video at this address, as the browser reads it from the file. */
const lengthOf = (page: Page, src: string) =>
  page.evaluate(
    (src) =>
      new Promise<number>((resolve, reject) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.onloadedmetadata = () => resolve(video.duration);
        video.onerror = () => reject(new Error(`${src} does not play`));
        video.src = src;
      }),
    src,
  );

// Each view on the home page links the docs page that explains it, by a link that names that page, and the clip of the
// demo that shows it, by a link that says how long the clip is. The Overview has no page of its own; its link explains
// the open workloads it counts. The Policy map also links the editor it opens, and Traffic the pages its reader needs
// next: how Istio decides, and the egress the mesh needs.
test('each view on the home page links its docs page and its clip', async ({ page }) => {
  await page.goto('/');
  const views = page.getByRole('region', { name: 'From every cluster to one call' }).getByRole('article');
  const linked = [];
  for (const view of await views.all()) {
    const links = [];
    for (const link of await view.getByRole('link').all()) {
      links.push({ text: await link.innerText(), path: new URL(await link.evaluate((anchor: HTMLAnchorElement) => anchor.href)).pathname });
    }
    linked.push({ view: await view.getByRole('heading').innerText(), links });
  }
  const clip = (what: string, name: string) => ({ text: expect.stringMatching(new RegExp(`^Watch the ${what}, \\d+ seconds$`)), path: `/docs/demo/${name}.mp4` });
  expect(linked).toEqual([
    { view: 'Overview', links: [{ text: 'What makes a workload open', path: '/docs/open-workloads.html' }, clip('Overview', 'overview')] },
    {
      view: 'Policy map',
      links: [{ text: 'How the Policy map works', path: '/docs/policy-map.html' }, { text: 'How the editor works', path: '/docs/editing.html' }, clip('Policy map', 'policy-map')],
    },
    {
      view: 'Traffic',
      links: [
        { text: 'How the Traffic view works', path: '/docs/traffic.html' },
        { text: 'How Istio decides who gets in', path: '/docs/istio-authorization-policies.html' },
        { text: 'The egress the mesh needs', path: '/docs/mesh-egress.html' },
        clip('Traffic view', 'traffic'),
      ],
    },
    { view: 'Outbound', links: [{ text: 'How the Outbound view works', path: '/docs/outbound.html' }, clip('Outbound view', 'outbound')] },
    { view: 'Findings from Kubescape', links: [{ text: 'How the Findings view works', path: '/docs/findings.html' }, clip('Findings view', 'findings')] },
  ]);
});

// Each clip link answers with an MP4 that the browser plays, as long as its link says, to the second.
test('each clip link answers with a video as long as the link says', async ({ page }) => {
  await page.goto('/');
  const clips = page.getByRole('region', { name: 'From every cluster to one call' }).getByRole('link', { name: /^Watch the / });
  const said = [];
  const found = [];
  for (const link of await clips.all()) {
    const text = await link.innerText();
    const href = await link.evaluate((anchor: HTMLAnchorElement) => anchor.href);
    const response = await page.request.get(href);
    said.push({ text, status: 200, type: 'video/mp4' });
    found.push({ text: text.replace(/\d+ seconds$/, `${Math.round(await lengthOf(page, href))} seconds`), status: response.status(), type: response.headers()['content-type'] });
  }
  expect(said.length).toBe(5);
  expect(found).toEqual(said);
});

// The site is served at the root of its own domain, so every address search engines and link previews read names it
// there: scripts/check-site.sh holds them to baseURL in site/hugo.toml, whatever it says, and this test holds baseURL to
// the address the site is published at. robots.txt is read there too, since crawlers read it only at a host's root.
test('the pages, the sitemap and robots.txt name the site at https://netatlas.dev/', async ({ page }) => {
  const named = [];
  for (const path of ['/', '/docs/install.html']) {
    await page.goto(path);
    const head = (selector: string, attribute: string) => page.locator(selector).getAttribute(attribute);
    named.push({
      canonical: await head('link[rel="canonical"]', 'href'),
      url: await head('meta[property="og:url"]', 'content'),
      image: await head('meta[property="og:image"]', 'content'),
    });
  }
  expect(named).toEqual([
    { canonical: 'https://netatlas.dev/', url: 'https://netatlas.dev/', image: 'https://netatlas.dev/social.png' },
    { canonical: 'https://netatlas.dev/docs/install.html', url: 'https://netatlas.dev/docs/install.html', image: 'https://netatlas.dev/social.png' },
  ]);
  await page.goto('/');
  const graph = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}')['@graph'];
  expect(graph.find((node: { '@type': string }) => node['@type'] === 'WebSite').url).toBe('https://netatlas.dev/');
  const robots = await (await page.request.get('/robots.txt')).text();
  expect(robots.split('\n')).toContain('Sitemap: https://netatlas.dev/sitemap.xml');
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].flatMap((match) => match[1] ?? []);
  expect(listed.filter((address) => !address.startsWith('https://netatlas.dev/'))).toEqual([]);
  expect(listed).toContain('https://netatlas.dev/docs/install.html');
});

// The hero plays the demo with the browser's own controls; it has no sound, so a text beside it says what it shows.
test("the hero's video plays the demo, between 20 and 90 seconds long, in each of its files", async ({ page }) => {
  await page.goto('/');
  const video = heroVideo(page);
  await expect(video).toHaveCount(1);
  const played = await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true;
    await element.play();
    element.pause();
    return { seconds: element.duration, src: element.currentSrc };
  });
  expect(played.seconds).toBeGreaterThan(20);
  expect(played.seconds).toBeLessThan(90);
  // Every file the video offers is the same walk: the browser reads the same length from each, to a tenth of a second.
  const sources = await video.locator('source').evaluateAll((all: HTMLSourceElement[]) => all.map((source) => source.src));
  expect(sources).toContain(played.src);
  for (const source of sources) expect(Math.abs((await lengthOf(page, source)) - played.seconds)).toBeLessThan(0.1);
  // The text the video names walks the same five views, in the order the video shows them.
  const text = await page.locator(`[id="${await video.getAttribute('aria-describedby')}"]`).innerText();
  expect([...text.matchAll(/\b(Overview|Policy map|editor|Traffic map|Outbound view|Findings view)\b/g)].map((found) => found[1]).filter((name, at, all) => all.indexOf(name) === at)).toEqual([
    'Overview',
    'Policy map',
    'editor',
    'Traffic map',
    'Outbound view',
    'Findings view',
  ]);
});

for (const { width, budget } of widths) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${width} px wide, ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 800 }, colorScheme });

      for (const { name, path, pictures } of pages) {
        test(`${name} does not scroll sideways`, async ({ page }) => {
          await page.goto(path);
          const widths = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }));
          expect(widths).toEqual({ scrollWidth: width, clientWidth: width });
        });

        test(`every picture on ${name} loads`, async ({ page }) => {
          await page.goto(path);
          // A picture below the first screen loads only when it comes near the viewport.
          for (const picture of await page.locator('img').all()) await picture.scrollIntoViewIfNeeded();
          await expect.poll(() => page.evaluate(() => [...document.images].filter((image) => !image.complete).length)).toBe(0);
          const shown = await page.evaluate(() =>
            [...document.images].map((image) => ({
              path: new URL(image.currentSrc).pathname.replace(/_hu_[0-9a-f]+(?=\.\w+$)/, ''),
              loaded: image.naturalWidth > 0,
            })),
          );
          expect(shown).toEqual(pictures.map((picture) => ({ path: picture, loaded: true })));
        });

        test(`the top bar of ${name} shows Docs and GitHub, and the keyboard reaches them`, async ({ page }) => {
          await page.goto(path);
          const bar = page.getByRole('banner');
          const docs = bar.getByRole('link', { name: 'Docs', exact: true });
          const github = bar.getByRole('link', { name: 'GitHub', exact: true });
          expect([await docs.isVisible(), await github.isVisible()]).toEqual([true, true]);
          expect([new URL(await docs.evaluate((link: HTMLAnchorElement) => link.href)).pathname, await github.getAttribute('href')]).toEqual([
            '/docs/install.html',
            'https://github.com/kitecorp/netatlas',
          ]);
          // Tab from the top of the page, naming each element it reaches.
          const reached: string[] = [];
          for (let step = 0; step < 5; step++) {
            await page.keyboard.press('Tab');
            reached.push(await page.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
          }
          expect(reached).toEqual(['Skip to content', 'netatlas', 'Docs', 'GitHub', 'Star on GitHub']);
        });

        test(`the footer of ${name} links every docs page by its short name, each on one line within the screen`, async ({ page }) => {
          await page.goto(path);
          const list = page.getByRole('contentinfo').getByRole('navigation', { name: 'Documentation' });
          const links = [];
          for (const link of await list.getByRole('link').all()) {
            const box = await link.boundingBox();
            links.push({
              path: new URL(await link.evaluate((anchor: HTMLAnchorElement) => anchor.href)).pathname,
              name: await link.innerText(),
              // The lines its words are set on: one box of the text for each.
              lines: await link.evaluate((anchor) => {
                const text = document.createRange();
                text.selectNodeContents(anchor);
                return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
              }),
              shown: (await link.isVisible()) && box !== null && box.x >= 0 && box.x + box.width <= width,
            });
          }
          expect(links).toEqual(docs.map((doc) => ({ ...doc, lines: 1, shown: true })));
        });

        test(`the fonts of ${name} load from the site`, async ({ page }) => {
          await page.goto(path);
          const faces = await page.evaluate(async () => {
            await document.fonts.ready;
            const all = [...document.fonts];
            return {
              failed: all.filter((face) => face.status === 'error').map((face) => `${face.family} ${face.weight}`),
              loaded: [...new Set(all.filter((face) => face.status === 'loaded').map((face) => face.family.replaceAll('"', '')))].sort(),
              // Where each font file came from: its folder on the site, or its whole address when another host served it.
              from: [
                ...new Set(
                  performance
                    .getEntriesByType('resource')
                    .map((entry) => new URL(entry.name))
                    .filter((address) => /\.(woff2?|ttf|otf)$/.test(address.pathname))
                    .map((address) => (address.origin === location.origin ? address.pathname.replace(/[^/]+$/, '') : address.href)),
                ),
              ].sort(),
            };
          });
          expect(faces).toEqual({
            failed: [],
            loaded: ['Inter', 'JetBrains Mono', 'Space Grotesk'],
            from: ['/fonts/inter/', '/fonts/jetbrains-mono/', '/fonts/space-grotesk/'],
          });
        });
      }

      // Every picture the page fetches counts, the video's poster too, which the browser fetches for the video.
      test(`the pictures of the home page weigh under ${budget / 1000} kB`, async ({ page }) => {
        await page.goto('/');
        for (const picture of await page.locator('img').all()) await picture.scrollIntoViewIfNeeded();
        await expect.poll(() => page.evaluate(() => [...document.images].filter((image) => !image.complete).length)).toBe(0);
        const fetched = await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .filter((entry) => /\.(webp|png|jpe?g|gif|avif|svg)$/.test(new URL(entry.name).pathname))
            .map((entry) => ({ path: new URL(entry.name).pathname, bytes: (entry as PerformanceResourceTiming).encodedBodySize })),
        );
        expect(fetched.map((picture) => picture.path)).toContain('/docs/demo/netatlas-demo.webp');
        expect(fetched.reduce((sum, picture) => sum + picture.bytes, 0)).toBeLessThan(budget);
      });

      // A picture made smaller than the space it fills looks blurred: each file the browser picks is at least as wide,
      // in pixels, as the picture is drawn on the screen.
      test('every picture on the home page is drawn from a file at least as wide as it is shown', async ({ page }) => {
        await page.goto('/');
        for (const picture of await page.locator('img').all()) await picture.scrollIntoViewIfNeeded();
        await expect.poll(() => page.evaluate(() => [...document.images].filter((image) => !image.complete).length)).toBe(0);
        const sharp = await page.evaluate(() =>
          Promise.all(
            [...document.images].map(async (image) => {
              const file = await createImageBitmap(await (await fetch(image.currentSrc)).blob());
              return file.width >= image.getBoundingClientRect().width * devicePixelRatio;
            }),
          ),
        );
        expect(sharp).toEqual([true, true, true, true, true]);
      });

      // The video keeps its place on the page while its poster loads, which the test holds back until the place is
      // measured, and fits the screen's width.
      test('the demo video keeps its place while its poster loads, within the screen', async ({ page }) => {
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        await page.route(/\/docs\/demo\/[^/]+\.(jpg|webp|png)$/, async (route) => {
          await held;
          await route.continue();
        });
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        const video = heroVideo(page);
        const before = await video.boundingBox();
        const src = await video.evaluate((element: HTMLVideoElement) => element.poster);
        const poster = page.waitForResponse(src);
        release();
        await poster;
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const after = await video.boundingBox();
        expect(after).toEqual(before);
        expect(before === null ? null : { right: before.x + before.width <= width, ratio: Math.round((before.width / before.height) * 100) / 100 }).toEqual({ right: true, ratio: 1.78 });
      });

      test('a click on the command on the first screen selects the whole command', async ({ page }) => {
        await page.goto('/');
        const hero = page.getByRole('region', { name: /^See what can reach what/ });
        await hero.getByText('helm install netatlas', { exact: true }).click();
        const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
        expect([selected.slice(0, 'helm install netatlas'.length), selected.slice(-'-f values.yaml'.length)]).toEqual([
          'helm install netatlas',
          '-f values.yaml',
        ]);
      });
    });
  }
}
