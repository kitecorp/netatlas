import { expect, test, type Locator, type Page } from '@playwright/test';

// The built site at a phone's width and a laptop's, in light and in dark: the landing page and a docs page.
// pictures lists, in page order, the picture every <img> shows: the path of the file under docs/screenshots/ it is made
// from, in the format the browser was given. The build writes each picture in several widths, named <name>_hu_<hash>,
// and the browser picks one. The home page shows none: its two drawings are SVG written in the page, and the demo's
// poster belongs to its video, which is not an <img>.
const pages: { name: string; path: string; pictures: string[] }[] = [
  { name: 'the home page', path: '/', pictures: [] },
  { name: 'docs/install.html', path: '/docs/install.html', pictures: [] },
];
// Every kind of page the site builds: those above, and the two pages not built from a file under docs/, the docs index
// (docs/index.html, which a link names by its folder) and the privacy note. Each has the same top bar and footer.
const everyPage = [...pages, { name: 'the docs index', path: '/docs/' }, { name: 'the privacy note', path: '/privacy.html' }];
// The docs pages the docs index lists, in the order of the README's Documentation list, each by its link text there and
// with the line the README gives it there, the text after the colon, as a reader sees it. The last page has no line.
const docs = [
  { path: '/docs/install.html', name: 'Install', line: 'the chart, its values, signing in, port-forward, health, the ingress and upgrading.' },
  { path: '/docs/access-mode.html', name: 'Access mode', line: 'the chart in a cluster netatlas reads, with only the read access.' },
  { path: '/docs/clusters.html', name: 'Clusters', line: 'adding a cluster on the page, removing it, the clusters value, and reading a cluster with a token.' },
  { path: '/docs/eks.html', name: 'EKS', line: "reading EKS clusters with the pod's AWS role." },
  { path: '/docs/policy-map.html', name: 'Policy map', line: 'which workload may call which, by NetworkPolicy and by Istio, and how to move around the map.' },
  { path: '/docs/open-workloads.html', name: 'Open workloads', line: 'what open means, where netatlas shows it, and how to close one.' },
  {
    path: '/docs/istio-authorization-policies.html',
    name: 'Istio AuthorizationPolicies',
    line: 'how Istio decides, what netatlas draws for each policy, and the calls Istio refused.',
  },
  { path: '/docs/mesh-egress.html', name: 'Egress the mesh needs', line: 'egress policies that cut a workload off from istiod or DNS, and the rule that fixes each.' },
  { path: '/docs/editing.html', name: 'Editing and Apply', line: "the editor, Copy YAML, and Apply with netatlas's account or your own token." },
  { path: '/docs/traffic.html', name: 'Traffic', line: "Prometheus access, what the figures and marks mean, and what Istio's metrics cannot tell." },
  {
    path: '/docs/outbound.html',
    name: 'Outbound',
    line: 'the part of the Traffic page for what leaves a cluster: each destination, the workloads that may call it and the ones that do.',
  },
  { path: '/docs/findings.html', name: 'Findings', line: "Kubescape's results per workload, installing Kubescape for netatlas, and what each state means." },
  { path: '/docs/kubescape.html', name: 'Kubescape', line: "installing Kubescape with netatlas's chart, and what its node agent needs from each node." },
  { path: '/docs/connections.html', name: 'Connections', line: 'the calls Kubescape saw, on the Policy map, in the panel and in Outbound, and what it cannot see.' },
  { path: '/docs/suggested-policies.html', name: 'Suggested policies', line: "Kubescape's suggested NetworkPolicy per workload, what it would change, and creating it." },
  { path: '/docs/todo.html', name: 'What netatlas does not do yet', line: '' },
];
// The footer's Documentation column: five docs pages, by their names in the README's Documentation list, then the docs
// index. The whole list is on the docs index, so the footer stays short.
const footerDocs = [
  { path: '/docs/install.html', name: 'Install' },
  { path: '/docs/clusters.html', name: 'Clusters' },
  { path: '/docs/policy-map.html', name: 'Policy map' },
  { path: '/docs/editing.html', name: 'Editing and Apply' },
  { path: '/docs/findings.html', name: 'Findings' },
  { path: '/docs/', name: 'All documentation' },
];
// The footer's Project column, each link with where it leads: its path when it stays on the site, its address when it
// leaves.
const project = [
  { name: 'GitHub', to: 'https://github.com/kitecorp/netatlas' },
  { name: 'Artifact Hub', to: 'https://artifacthub.io/packages/helm/netatlas/netatlas' },
  { name: 'Licence: Apache-2.0', to: 'https://github.com/kitecorp/netatlas/blob/master/LICENSE' },
  { name: 'Privacy', to: '/privacy.html' },
];
// The note's date is the day the site is first served through the proxy the note names, and that day may still move,
// so it is written once.
const NOTE_UPDATED = '2 December 2026';
// The privacy note as a reader meets it: the title and description its page gives search engines and link previews,
// its paragraphs, word for word, as a reader sees them, and its links in the order the text gives them. The links are
// every address the note leads to, so an address added to or dropped from the text fails here. elements is every
// element of the note, its title and what follows it, in the order the page holds them, so a heading, a list, a table
// or a picture added to it fails here too, though none of them is a paragraph: the note is its title, its paragraphs,
// their links and one bold label.
const privacy = {
  elements: ['h1', 'p', 'a', 'p', 'a', 'p', 'p', 'p', 'p', 'a', 'a', 'p', 'a', 'a', 'a', 'p', 'p', 'strong', 'a', 'p', 'a', 'p'],
  title: 'Privacy: who runs netatlas.dev and what Cloudflare counts',
  description: 'Who runs netatlas.dev, what Cloudflare and GitHub receive when you open a page, what is counted, the legal basis, your rights and where to complain.',
  paragraphs: [
    'netatlas.dev is run by EchoStream SRL, Cluj-Napoca, Romania, the company behind Transferify. EchoStream SRL is the controller of the processing described here, except for what Cloudflare and GitHub do with this data for their own purposes, described below. Contact: support@transferify.eu.',
    'Our pages set no cookies and run no analytics or tracking script in your browser. Cloudflare protects the site against attacks: if it finds a request suspicious, it may block it or show a Cloudflare check page instead, which runs a Cloudflare script in your browser and stores Cloudflare cookies, among them one that records that you passed the check.',
    "When you open a page, your browser sends the usual request data, including your IP address, the page address, your browser's user agent and, if you followed a link, the address of the page or site you came from. Cloudflare, Inc. receives this data first and delivers our pages to you on our behalf. It passes requests for our pages, with your IP address, on to GitHub, Inc., which hosts them. No law or contract requires you to provide this data, but no page can be delivered to your browser without your IP address and the page address.",
    'Cloudflare also shows us totals, such as the number of requests and unique visitors and the countries they come from, and a sample of individual requests with their IP addresses, which its documentation says it keeps for 31 days. We use this only to know how much the documentation is read and to keep the site available and secure, and we keep no copy of it ourselves.',
    'Our legal basis is our legitimate interest in publishing the netatlas documentation, keeping it available and secure, and knowing how much it is read (Article 6(1)(f) GDPR). You can ask us how we weighed this interest against your rights.',
    'Cloudflare and GitHub also use this data for their own purposes, such as security, as controllers under their privacy policies (Cloudflare, GitHub), which give their contact details and the criteria for how long they keep it, but no fixed period.',
    'Cloudflare, Inc. and GitHub, Inc. are in the United States and are certified under the EU-U.S. Data Privacy Framework, for which the European Commission adopted an adequacy decision on 10 July 2023 (Decision (EU) 2023/1795). Cloudflare says that it and its group companies may also access the data from other countries, under standard contractual clauses.',
    "You may ask us for access to your data, its correction or erasure, or the restriction of its processing. The only records of your visits that we can see are in Cloudflare's 31-day sample; to look for yours, we need your IP address and the time of your visit. For what Cloudflare and GitHub keep for their own purposes, use the contact details in their privacy policies.",
    'Your right to object: you may object at any time, on grounds relating to your situation, to the processing we are responsible for, described above, by writing to support@transferify.eu.',
    'You may also complain to a data protection authority, in particular in the EU country where you live, where you work or where you believe the law was broken. In Romania this is ANSPDCP (dataprotection.ro).',
    `Last updated: ${NOTE_UPDATED}`,
  ],
  links: [
    { name: 'support@transferify.eu', to: 'mailto:support@transferify.eu' },
    { name: 'Cloudflare cookies', to: 'https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/' },
    { name: 'Cloudflare', to: 'https://www.cloudflare.com/privacypolicy/' },
    { name: 'GitHub', to: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
    { name: 'Decision (EU) 2023/1795', to: 'https://eur-lex.europa.eu/eli/dec_impl/2023/1795/oj' },
    { name: 'its group companies', to: 'https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/' },
    { name: 'standard contractual clauses', to: 'https://eur-lex.europa.eu/eli/dec_impl/2021/914/oj' },
    { name: 'support@transferify.eu', to: 'mailto:support@transferify.eu' },
    { name: 'dataprotection.ro', to: 'https://www.dataprotection.ro/' },
  ],
};
// Each width the site is opened at, with the most the home page's pictures may weigh together there, in bytes, as
// Chromium fetches them at a device pixel ratio of 1.
const widths = [
  { width: 375, budget: 250_000 },
  { width: 1280, budget: 500_000 },
];

/** The demo's video: the whole walk npm run demo records, which docs/demo/ holds, in the section named The demo. */
const demoVideo = (page: Page) => page.getByRole('region', { name: 'The demo', exact: true }).locator('video');

/** The first screen's drawing of the two example clusters, by the start of the title that names it. */
const clusterMap = (page: Page) => page.getByRole('img', { name: /^Two example clusters/ });
/** The Policy map section's drawing of one cluster, by the start of its title. */
const policyMap = (page: Page) => page.getByRole('img', { name: /^The Policy map of one cluster/ });

/** Two frames of the page drawn, so what a change of state redraws is on the screen. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** Where a link leads, as the browser resolves it: its path when it stays on the site, its whole address when it leaves. */
const whereTo = (link: Locator) =>
  link.evaluate((anchor: HTMLAnchorElement) => {
    const address = new URL(anchor.href);
    return address.origin === location.origin ? address.pathname : address.href;
  });

/** An element by its role and its name in the browser's accessibility tree, such as "link Docs". */
async function named(element: Locator): Promise<string> {
  const snapshot = await element.ariaSnapshot();
  return /^- (\w+) "([^"]*)"/.exec(snapshot)?.slice(1, 3).join(' ') ?? snapshot;
}

/** The element that has focus, as named gives it. */
const focused = (page: Page) => named(page.locator(':focus'));

/**
 * How many pixels of two screenshots of one element differ by more than half of a colour channel's range. A mark drawn
 * or left out moves a pixel that far. When a layer is shown again, Chromium redraws the part of the drawing around it
 * and smooths a few edges there a little differently, by up to 49 of 255 on the approved drawing, so a layer shown
 * again counts 0 and a layer hidden counts its pixels.
 */
async function differing(page: Page, first: Buffer, second: Buffer): Promise<number> {
  return page.evaluate(
    async ([one, other]) => {
      const read = async (data: string) => {
        const picture = new Image();
        picture.src = `data:image/png;base64,${data}`;
        await picture.decode();
        const canvas = new OffscreenCanvas(picture.width, picture.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('no 2d canvas');
        context.drawImage(picture, 0, 0);
        return context.getImageData(0, 0, picture.width, picture.height).data;
      };
      const [a, b] = await Promise.all([read(one), read(other)]);
      // Two screenshots of different sizes differ in every pixel.
      if (a.length !== b.length) return Math.max(a.length, b.length) / 4;
      let count = 0;
      for (let at = 0; at < a.length; at += 4) {
        const most = Math.max(...[0, 1, 2].map((channel) => Math.abs((a[at + channel] ?? 0) - (b[at + channel] ?? 0))));
        if (most > 127) count++;
      }
      return count;
    },
    [first.toString('base64'), second.toString('base64')] as const,
  );
}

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

// The home page draws one view, the Policy map, and links the docs page that explains it, by a link that names that
// page. Every docs page is linked from the docs index, which the footer of every page links; their own tests below hold
// both.
test('the Policy map on the home page links its docs page', async ({ page }) => {
  await page.goto('/');
  const linked = [];
  for (const view of await page.getByRole('region', { name: 'Policy map', exact: true }).all()) {
    const links = [];
    for (const link of await view.getByRole('link').all()) {
      links.push({ text: await link.innerText(), path: new URL(await link.evaluate((anchor: HTMLAnchorElement) => anchor.href)).pathname });
    }
    linked.push({ view: await view.getByRole('heading', { level: 2 }).innerText(), links });
  }
  expect(linked).toEqual([{ view: 'Policy map', links: [{ text: 'How the Policy map works', path: '/docs/policy-map.html' }] }]);
});

// The two sentences that said what netatlas sends and calls outside your clusters left the home page with its section
// on what netatlas reads; the install guide says them, word for word, as one paragraph of their own. From 0.5.0 netatlas
// has a sign-in page, beside which "needs no account" would read as "needs no sign-in", so the account is one with us.
test('the install guide says what netatlas sends and what it calls outside your clusters', async ({ page }) => {
  await page.goto('/docs/install.html');
  const sentences = [
    'netatlas runs in your own cluster, needs no account with us and sends nothing to us.',
    'Outside your clusters it calls only the Prometheus you name and, for an EKS login through IAM roles for service accounts, AWS STS.',
  ];
  const paragraphs = await page.getByRole('main').getByRole('paragraph').allInnerTexts();
  expect(paragraphs.filter((text) => sentences.some((sentence) => text.includes(sentence)))).toEqual([sentences.join(' ')]);
});

// The docs index, where Docs in the top bar and All documentation in the footer lead, is the one list of the docs pages:
// each once, in the order of the README's Documentation list, by its link text there and followed by the line the README
// gives it. The privacy note is not a docs page, so it is not listed.
test("the docs index lists every docs page once, in the README's order, each followed by its line there", async ({ page }) => {
  await page.goto('/docs/');
  const main = page.getByRole('main');
  const listed = [];
  for (const item of await main.getByRole('listitem').all()) {
    const link = item.getByRole('link');
    const name = await link.innerText();
    const text = (await item.innerText()).replace(/\s+/g, ' ').trim();
    // What the item says after the link, past the colon or the line end that may part them.
    listed.push({ path: await whereTo(link), name, line: text.startsWith(name) ? text.slice(name.length).replace(/^[\s:]+/, '') : text });
  }
  const linked = [];
  for (const link of await main.getByRole('link').all()) linked.push(await whereTo(link));
  expect({
    h1: await page.getByRole('heading', { level: 1 }).allInnerTexts(),
    listed,
    // Each link of the page's main part to a docs page: a page linked twice there would show twice.
    linked: linked.filter((to) => /^\/docs\/[^/]+\.html$/.test(to)),
  }).toEqual({ h1: ['Documentation'], listed: docs, linked: docs.map((doc) => doc.path) });
});

// The privacy note says its whole text word for word, the address to write to as a link that opens mail to it, under
// the title and description a search result shows for it. The note says our pages set no cookies, and it names the
// proxy and the host as the ones a page's request reaches, so the page must ask no other host for anything. Both are
// read from the browser that opened it: its cookies, and the host of every request it made once the page and its fonts
// had loaded.
test('the privacy note gives its title, description and whole text word for word, and its page sets no cookie and fetches nothing from another host', async ({ page, baseURL }) => {
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto('/privacy.html');
  await page.evaluate(() => document.fonts.ready);
  await twoFrames(page);
  const main = page.getByRole('main');
  const links = [];
  for (const link of await main.getByRole('link').all()) links.push({ name: await link.innerText(), to: await whereTo(link) });
  expect({
    h1: await page.getByRole('heading', { level: 1 }).allInnerTexts(),
    // The note's title and every element after it, held by one parent: the page's layout around them is not the note.
    elements: await main.getByRole('heading', { level: 1 }).evaluate((h1) => [...(h1.parentElement?.querySelectorAll('*') ?? [])].map((element) => element.localName)),
    title: await page.title(),
    description: await page.locator('meta[name="description"]').getAttribute('content'),
    paragraphs: await main.getByRole('paragraph').allInnerTexts(),
    links,
    cookies: await page.context().cookies(),
    hosts: [...new Set(requested.map((address) => new URL(address).origin))],
  }).toEqual({ h1: ['Privacy'], ...privacy, cookies: [], hosts: [new URL(baseURL ?? '').origin] });
});

// In the top bar's Main navigation and the footer's two lists, a link to the page the reader is on tells a screen reader
// so, with aria-current="page", and no other link of those lists does. The brand is outside the rule. The home page and
// a docs page the footer does not name are the page of none of those links.
test('the links of the bar and the footer to the page a reader is on say so, and no others do', async ({ page }) => {
  const visited = ['/', '/docs/', '/privacy.html', '/docs/install.html', '/docs/clusters.html', '/docs/policy-map.html', '/docs/editing.html', '/docs/findings.html', '/docs/eks.html'];
  const read = [];
  for (const path of visited) {
    await page.goto(path);
    const lists = [
      { list: 'Main', within: page.getByRole('banner').getByRole('navigation', { name: 'Main', exact: true }) },
      { list: 'Documentation', within: page.getByRole('contentinfo').getByRole('navigation', { name: 'Documentation', exact: true }) },
      { list: 'Project', within: page.getByRole('contentinfo').getByRole('navigation', { name: 'Project', exact: true }) },
    ];
    const current: string[] = [];
    for (const { list, within } of lists) {
      for (const link of await within.getByRole('link').all()) {
        const value = await link.getAttribute('aria-current');
        if (value !== null) current.push(`${list}: ${await link.innerText()} (${value})`);
      }
    }
    read.push({ path, current });
  }
  expect(read).toEqual([
    { path: '/', current: [] },
    { path: '/docs/', current: ['Main: Docs (page)', 'Documentation: All documentation (page)'] },
    { path: '/privacy.html', current: ['Project: Privacy (page)'] },
    { path: '/docs/install.html', current: ['Documentation: Install (page)'] },
    { path: '/docs/clusters.html', current: ['Documentation: Clusters (page)'] },
    { path: '/docs/policy-map.html', current: ['Documentation: Policy map (page)'] },
    { path: '/docs/editing.html', current: ['Documentation: Editing and Apply (page)'] },
    { path: '/docs/findings.html', current: ['Documentation: Findings (page)'] },
    { path: '/docs/eks.html', current: [] },
  ]);
});

// From 0.5.0 a person signs in, so the home page answers who can open netatlas with the sentence every public page of
// netatlas uses for it (design section 15), in place of 0.4.0's answer. Each question is paired with the paragraph under
// it, in the order the page gives them.
test('the home page answers who can open netatlas with its sign-in page', async ({ page }) => {
  await page.goto('/');
  const questions = page.getByRole('region', { name: 'Questions', exact: true });
  const asked = await questions.getByRole('heading', { level: 3 }).allInnerTexts();
  const answers = await questions.getByRole('paragraph').allInnerTexts();
  expect(asked.map((question, i) => [question, answers[i]]).filter(([question]) => question === 'Who can open netatlas?')).toEqual([
    [
      'Who can open netatlas?',
      'netatlas has a sign-in page with one username and password per install. Everyone who signs in sees every cluster and may apply NetworkPolicies as the mode allows. Serve it over TLS, or open it through kubectl port-forward.',
    ],
  ]);
});

// The site is served at the root of its own domain, so every address search engines and link previews read names it
// there: scripts/check-site.sh holds them to baseURL in site/hugo.toml, whatever it says, and this test holds baseURL to
// the address the site is published at. robots.txt is read there too, since crawlers read it only at a host's root.
test('the pages, the sitemap and robots.txt name the site at https://netatlas.dev/', async ({ page }) => {
  const named = [];
  // The docs index is named by its folder, as the home page is, and the privacy note by its file.
  for (const path of ['/', '/docs/install.html', '/docs/', '/privacy.html']) {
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
    { canonical: 'https://netatlas.dev/docs/', url: 'https://netatlas.dev/docs/', image: 'https://netatlas.dev/social.png' },
    { canonical: 'https://netatlas.dev/privacy.html', url: 'https://netatlas.dev/privacy.html', image: 'https://netatlas.dev/social.png' },
  ]);
  await page.goto('/');
  const graph = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}')['@graph'];
  expect(graph.find((node: { '@type': string }) => node['@type'] === 'WebSite').url).toBe('https://netatlas.dev/');
  const robots = await (await page.request.get('/robots.txt')).text();
  expect(robots.split('\n')).toContain('Sitemap: https://netatlas.dev/sitemap.xml');
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].flatMap((match) => match[1] ?? []);
  expect(listed.filter((address) => !address.startsWith('https://netatlas.dev/'))).toEqual([]);
  expect(listed).toEqual(expect.arrayContaining(['https://netatlas.dev/docs/install.html', 'https://netatlas.dev/docs/', 'https://netatlas.dev/privacy.html']));
});

// The demo section plays the demo with the browser's own controls, the one place the site plays it; it has no sound,
// so a text beside it says what it shows.
test("the demo section's video plays the demo, between 20 and 90 seconds long, in each of its files", async ({ page }) => {
  await page.goto('/');
  const video = demoVideo(page);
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
  expect([...text.matchAll(/\b(Overview|Policy map|editor|Traffic map|Outbound|Findings view)\b/g)].map((found) => found[1]).filter((name, at, all) => all.indexOf(name) === at)).toEqual([
    'Overview',
    'Policy map',
    'editor',
    'Traffic map',
    'Outbound',
    'Findings view',
  ]);
});

for (const { width, budget } of widths) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${width} px wide, ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 800 }, colorScheme });

      /** Whether the element is drawn, the whole of its box within the screen's width. */
      const withinScreen = async (element: Locator) => {
        const box = await element.boundingBox();
        return (await element.isVisible()) && box !== null && box.x >= 0 && box.x + box.width <= width;
      };

      for (const { name, path } of everyPage) {
        test(`${name} does not scroll sideways`, async ({ page }) => {
          await page.goto(path);
          const widths = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }));
          expect(widths).toEqual({ scrollWidth: width, clientWidth: width });
        });

        // The bar links the repository once, as Star on GitHub, which keeps that name in the accessibility tree at every
        // width, where under 438 px it shows its star alone (e2e/site/access.spec.ts holds where its words show); Docs
        // leads to the docs index, and the name to the home page.
        test(`the top bar of ${name} shows Docs and Star on GitHub, and the keyboard reaches them`, async ({ page }) => {
          await page.goto(path);
          const links = [];
          for (const link of await page.getByRole('banner').getByRole('link').all()) {
            links.push({ link: await named(link), to: await whereTo(link), shown: await withinScreen(link) });
          }
          // Tab from the top of the page, naming each element it reaches by its text; the list above holds the names
          // the accessibility tree gives the same links.
          const reached: string[] = [];
          for (let step = 0; step < 4; step++) {
            await page.keyboard.press('Tab');
            reached.push(await page.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
          }
          expect({ links, reached }).toEqual({
            links: [
              { link: 'link netatlas', to: '/', shown: true },
              { link: 'link Docs', to: '/docs/', shown: true },
              { link: 'link Star on GitHub', to: 'https://github.com/kitecorp/netatlas', shown: true },
            ],
            reached: ['Skip to content', 'netatlas', 'Docs', 'Star on GitHub'],
          });
        });

        test(`the footer of ${name} links five docs pages and the docs index by their short names, each on one line within the screen`, async ({ page }) => {
          await page.goto(path);
          const list = page.getByRole('contentinfo').getByRole('navigation', { name: 'Documentation' });
          const links = [];
          for (const link of await list.getByRole('link').all()) {
            links.push({
              path: await whereTo(link),
              name: await link.innerText(),
              // The lines its words are set on: one box of the text for each.
              lines: await link.evaluate((anchor) => {
                const text = document.createRange();
                text.selectNodeContents(anchor);
                return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
              }),
              shown: await withinScreen(link),
            });
          }
          expect(links).toEqual(footerDocs.map((doc) => ({ ...doc, lines: 1, shown: true })));
        });

        // Docs left this column for the Documentation column's All documentation, which leads to the same page.
        test(`the footer of ${name} links GitHub, Artifact Hub, the licence and the privacy note`, async ({ page }) => {
          await page.goto(path);
          const list = page.getByRole('contentinfo').getByRole('navigation', { name: 'Project' });
          const links = [];
          for (const link of await list.getByRole('link').all()) {
            links.push({ name: await link.innerText(), to: await whereTo(link), shown: await withinScreen(link) });
          }
          expect(links).toEqual(project.map((link) => ({ ...link, shown: true })));
        });
      }

      for (const { name, path, pictures } of pages) {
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
      // in pixels, as the picture is drawn on the screen. Each <img> counts, then each video's poster, drawn as wide as
      // its video; the home page has one, the demo's.
      test('every picture on the home page is drawn from a file at least as wide as it is shown', async ({ page }) => {
        await page.goto('/');
        for (const picture of await page.locator('img').all()) await picture.scrollIntoViewIfNeeded();
        await expect.poll(() => page.evaluate(() => [...document.images].filter((image) => !image.complete).length)).toBe(0);
        const sharp = await page.evaluate(() =>
          Promise.all(
            [
              ...[...document.images].map((image) => ({ file: image.currentSrc, drawn: image })),
              ...[...document.querySelectorAll('video')].map((video) => ({ file: video.poster, drawn: video })),
            ].map(async ({ file, drawn }) => {
              const bitmap = await createImageBitmap(await (await fetch(file)).blob());
              return bitmap.width >= drawn.getBoundingClientRect().width * devicePixelRatio;
            }),
          ),
        );
        expect(sharp).toEqual([true]);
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
        const video = demoVideo(page);
        await expect(video).toHaveCount(1);
        const before = await video.boundingBox();
        const src = await video.evaluate((element: HTMLVideoElement) => element.poster);
        const poster = page.waitForResponse(src);
        release();
        await poster;
        await twoFrames(page);
        const after = await video.boundingBox();
        expect(after).toEqual(before);
        expect(before === null ? null : { right: before.x + before.width <= width, ratio: Math.round((before.width / before.height) * 100) / 100 }).toEqual({ right: true, ratio: 1.78 });
      });

      // A first install needs no values file: the chart reads the cluster it runs in by default, so the command ends with
      // its namespace and names none.
      test('a click on the command in the Install section selects the whole command, which names no values file', async ({ page }) => {
        await page.goto('/');
        const install = page.getByRole('region', { name: 'Install', exact: true });
        await install.getByText('helm install netatlas', { exact: true }).click();
        const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
        expect([selected.slice(0, 'helm install netatlas'.length), selected.slice(-'--create-namespace'.length), selected.includes('values.yaml')]).toEqual([
          'helm install netatlas',
          '--create-namespace',
          false,
        ]);
      });

      // The first screen says what netatlas shows and offers one thing to do, install it. The star is the top bar's
      // alone, so the first screen does not ask for it twice.
      test('the first screen says what netatlas shows and links the install guide', async ({ page }) => {
        await page.goto('/');
        const headline = 'See which workloads can call each other';
        const screen = page.getByRole('region', { name: headline, exact: true });
        const star = { name: 'Star on GitHub', exact: true };
        expect({
          h1: await page.getByRole('heading', { level: 1 }).allInnerTexts(),
          paragraphs: await screen.getByRole('paragraph').allInnerTexts(),
          install: await screen
            .getByRole('link', { name: 'Install with Helm', exact: true })
            .evaluateAll((links: HTMLAnchorElement[]) => links.map((link) => new URL(link.href).pathname)),
          stars: {
            banner: await page.getByRole('banner').getByRole('link', star).count(),
            screen: await screen.getByRole('link', star).count(),
            page: await page.getByRole('link', star).count(),
          },
        }).toEqual({
          h1: [headline],
          paragraphs: ['A map of every Kubernetes cluster you run. Open-source and self-hosted.'],
          install: ['/docs/install.html'],
          stars: { banner: 1, screen: 0, page: 1 },
        });
      });

      // Each switch of the map's key hides its layer and shows it again, from the keyboard. With reduced motion no line
      // flows, so the map is drawn the same each time its layers are the same (differing, above, says how close).
      test('each switch of the key hides its layer of the map and shows it again', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        await page.evaluate(() => document.fonts.ready);
        const key = page.getByRole('group', { name: 'Key to the map, with switches for its three layers', exact: true });
        const layers = ['NetworkPolicy', 'Istio policy', 'Kubescape finding'];
        const switched = [];
        for (const layer of layers) {
          const toggle = key.getByRole('checkbox', { name: layer, exact: true });
          await expect(toggle).toBeChecked();
          await toggle.focus();
          const shown = await clusterMap(page).screenshot();
          await page.keyboard.press('Space');
          await twoFrames(page);
          const off = await toggle.isChecked();
          const hidden = await clusterMap(page).screenshot();
          await page.keyboard.press('Space');
          await twoFrames(page);
          const on = await toggle.isChecked();
          const again = await clusterMap(page).screenshot();
          switched.push({
            layer,
            checked: [off, on],
            hides: (await differing(page, shown, hidden)) > 0,
            showsAgain: (await differing(page, shown, again)) === 0,
          });
        }
        expect(switched).toEqual(layers.map((layer) => ({ layer, checked: [false, true], hides: true, showsAgain: true })));
      });
    });
  }
}

// WCAG 2.2.2: what moves by itself on the first screen, the pulse around netatlas's own workload and the flow of the
// Istio lines, ends by itself within 5 seconds of the page opening, so the map is still from then on. The page's own
// clock times it: 6 seconds after the page opened, and 1 second later, the map is drawn the same.
test('the first screen stops moving within 5 seconds of the page opening', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => performance.now() >= 6000, undefined, { timeout: 15_000 });
  const first = await clusterMap(page).screenshot();
  const taken = await page.evaluate(() => performance.now());
  await page.waitForFunction((from) => performance.now() >= from + 1000, taken);
  const second = await clusterMap(page).screenshot();
  expect({ still: first.equals(second) }).toEqual({ still: true });
});

// WCAG 1.3.2: a screen reader reads the headline before the first screen's map and its long description, so the card
// comes before the map in the page's markup; the grid still draws the card beside or under the map. The map takes no
// focus, so the Tab order of the first screen is the same: the key's three switches, then Install with Helm, then the
// Policy map's link below the first screen. Each stop is named as the browser's accessibility tree names it.
test('the headline comes before the map in reading order, and the Tab order stays', async ({ page }) => {
  await page.goto('/');
  const map = await clusterMap(page).elementHandle();
  // compareDocumentPosition gives 4, DOCUMENT_POSITION_FOLLOWING, when the map comes after the h1, and 2 when before.
  const position = await page.getByRole('heading', { level: 1 }).evaluate((h1, other) => h1.compareDocumentPosition(other as Node), map);
  const stops: string[] = [];
  for (let step = 0; step < 9; step++) {
    await page.keyboard.press('Tab');
    stops.push(await focused(page));
  }
  expect({ position, stops }).toEqual({
    position: 4,
    stops: [
      'link Skip to content',
      'link netatlas',
      'link Docs',
      'link Star on GitHub',
      'checkbox NetworkPolicy',
      'checkbox Istio policy',
      'checkbox Kubescape finding',
      'link Install with Helm',
      'link How the Policy map works',
    ],
  });
});

// The card with the headline and the two cluster frames start on one line. A cluster frame is a rect that no other
// rect of the map holds; its line is 2 px wide on the edge of its box, so the line's outer edge is 1 px above the box.
// The card is the element that holds the h1. Under 900 px the card moves under the map, and the two frames still start
// on one line.
test('the card and the two clusters of the first screen start on one line', async ({ page }) => {
  const widths = [375, 700, 900, 1024, 1280];
  const lines = [];
  const measured = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const frames = (
      await clusterMap(page).evaluateAll((drawings) =>
        drawings.map((drawing) => {
          const boxes = [...drawing.querySelectorAll('rect')].map((rect) => rect.getBoundingClientRect());
          const holds = (outer: DOMRect, inner: DOMRect) =>
            outer !== inner && inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
          return boxes.filter((box) => !boxes.some((other) => holds(other, box))).map((box) => box.top - 1);
        }),
      )
    ).flat();
    const card =
      width >= 900
        ? await page.getByRole('heading', { level: 1 }).evaluateAll((all) => all.map((h1) => h1.parentElement?.getBoundingClientRect().top ?? Number.NaN))
        : [];
    const tops = [...card, ...frames];
    measured.push({ width, card, frames });
    lines.push({ width, frames: frames.length, cards: card.length, oneLine: tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 1 });
  }
  expect(lines, `the tops, in px: ${JSON.stringify(measured)}`).toEqual(widths.map((width) => ({ width, frames: 2, cards: width >= 900 ? 1 : 0, oneLine: true })));
});

// No label of either drawing touches a frame or another label. A frame is any rect of the drawing: a cluster, a
// namespace or a workload. Each label's box is inside a frame's box with room or clear of it, the room being the 1 px
// a 2 px line drawn on a box's edge takes on each side of it, and no two labels' boxes meet.
test('no label of either drawing touches a frame or another label', async ({ page }) => {
  // Just under 360 px the Policy map is as wide as the screen, so its labels are drawn their largest for their size
  // there, and the two lines in recommender's box come closest to each other (they met from 352 to 359 px when they
  // were 18 units apart).
  const widths = [320, 356, 375, 900, 1280];
  const drawings = [
    { drawing: 'the cluster map', image: clusterMap },
    { drawing: 'the Policy map', image: policyMap },
  ];
  const found = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    for (const { drawing, image } of drawings) {
      const read = await image(page).evaluateAll((svgs) =>
        svgs.map((svg) => {
          const room = 1;
          const labels = [...svg.querySelectorAll('text')].map((text) => ({ text: (text.textContent ?? '').trim(), box: text.getBoundingClientRect() }));
          const frames = [...svg.querySelectorAll('rect')].map((rect) => ({ at: `the rect at ${rect.getAttribute('x') ?? 0},${rect.getAttribute('y') ?? 0}`, box: rect.getBoundingClientRect() }));
          const inside = (box: DOMRect, frame: DOMRect) =>
            box.left >= frame.left + room && box.right <= frame.right - room && box.top >= frame.top + room && box.bottom <= frame.bottom - room;
          const clear = (box: DOMRect, frame: DOMRect) =>
            box.right <= frame.left - room || box.left >= frame.right + room || box.bottom <= frame.top - room || box.top >= frame.bottom + room;
          const meet = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          const touching: string[] = [];
          labels.forEach((label, at) => {
            for (const frame of frames) if (!inside(label.box, frame.box) && !clear(label.box, frame.box)) touching.push(`${label.text} touches ${frame.at}`);
            for (const other of labels.slice(at + 1)) if (meet(label.box, other.box)) touching.push(`${label.text} meets ${other.text}`);
          });
          return { labels: labels.length > 0, touching };
        }),
      );
      found.push({ width, drawing, read });
    }
  }
  expect(found).toEqual(widths.flatMap((width) => drawings.map(({ drawing }) => ({ width, drawing, read: [{ labels: true, touching: [] }] }))));
});
