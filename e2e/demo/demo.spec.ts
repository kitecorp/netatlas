import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCESS_OBJECTS_MS, deleteAccessObjects, makeAccessObjects } from '../kind/access-objects';
import { deleteExposureObjects, EXPOSURE_OBJECTS_MS, makeExposureObjects } from '../kind/exposure-objects';
import { DELETE_MESH_EGRESS_MS, deleteMeshEgressObjects, MAKE_MESH_EGRESS_MS, makeMeshEgressObjects, PROBE_EGRESS_TEXT, PROBE_EGRESS_WAIT, PROBE_POLICY, probeEgressLine } from '../kind/mesh-egress-objects';
import { rowCells } from '../kind/tables';
import { doCallCell, FIGURES_WAIT, IDLE_EDGE } from '../kind/traffic';

// The demo video: one walk through netatlas against the kind clusters, at a pace a person can follow, recorded as
// the frames Playwright's screencast sends and written as lists scripts/encode-demo.sh turns into the videos under
// docs/demo/. It shows only the example clusters, never a token or a terminal, and applies nothing: the policy it
// edits stays a draft in the browser, shown as YAML and copied. It goes through the Overview, the Policy map and the
// editor, Traffic, Outbound, Workloads with one workload's Behaviour, Findings, and Access with one workload's Access
// tab, each after its title card. atlas-b holds journey 34's example ways in for the walk, so its Policy map draws the
// Internet's lines, journey 08's example of an egress policy that cuts a sidecar off from istiod, so the Overview has
// egress the mesh needs to name and the editor a policy to fix: the shop's own policies let its sidecars reach istiod,
// and journey 36's example Roles and bindings, so Access names an account bound cluster-wide to every verb on every
// resource and the workload that runs as it. The whole walk stays under 90 seconds, so each view is held about as long
// as a person needs to read what the step names.
//
// The page is laid out 1440 CSS pixels wide, the width the README's pictures are taken at, where the editor shows both
// of its sides, and drawn at 1280 by 720 device pixels, so the text is drawn sharp at the video's size rather than
// shrunk after.
test.use({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1280 / 1440, timezoneId: 'UTC', permissions: ['clipboard-read', 'clipboard-write'] });

/** The video's size in pixels. */
const SIZE = { width: 1280, height: 720 };
/** How long the walk waits for netatlas's first read of Kubescape after an install, as the README's pictures do. */
const KUBESCAPE_WAIT = 90_000;
/** How long the video holds a title card before each view, and how long a pointer mark stays. */
const CARD = 1600;
const POINTER = 500;

// Playwright loads this file as CommonJS, so __dirname is this folder. The folder is ignored by git.
const OUT = join(__dirname, '../.generated/demo');
const FRAMES = join(OUT, 'frames');

/** The views in the order the walk shows them: each one's clip, title card and the line under the title. */
const VIEWS = [
  { clip: 'overview', title: 'Overview', line: 'Both example clusters, and what needs attention first' },
  { clip: 'policy-map', title: 'Policy map', line: 'Which workload may call which, and a fix drafted in the editor' },
  { clip: 'traffic', title: 'Traffic', line: 'The calls Istio measured, on the same map' },
  { clip: 'outbound', title: 'Outbound', line: 'What the workloads call outside the cluster' },
  { clip: 'workloads', title: 'Workloads', line: 'Every workload, and what Kubescape saw each container do' },
  { clip: 'findings', title: 'Findings', line: "Kubescape's vulnerabilities and failed controls for each workload" },
  { clip: 'access', title: 'Access', line: "Who may do what in the cluster, checked against Krane's risk rules" },
] as const;
type Clip = (typeof VIEWS)[number]['clip'];
/** Each view of VIEWS by its clip's name. */
const view = (clip: Clip) => {
  const found = VIEWS.find((each) => each.clip === clip);
  if (!found) throw new Error(`no view ${clip}`);
  return found;
};

/** A frame on disk and the time it reached the recorder, in ms. */
interface Frame {
  readonly file: string;
  readonly at: number;
}

/** A view as the walk showed it: when its clip starts, in ms. */
interface Shown {
  readonly clip: Clip;
  readonly start: number;
}

/**
 * The frames of the walk, and the times it marks: where each view starts and which frame is the poster of the whole
 * walk, the one picture the landing page and the README show of it. A clip has no poster, since no page shows one.
 */
class Recording {
  private readonly frames: Frame[] = [];
  private readonly shown: Shown[] = [];
  private posterAt = 0;
  /** What the walk shows, step by step, each with the time it starts, for timeline.txt. */
  private readonly steps: { readonly label: string; readonly at: number }[] = [];
  private end = 0;

  constructor(private readonly page: Page) {}

  async start(): Promise<void> {
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(FRAMES, { recursive: true });
    await this.page.screencast.start({
      size: SIZE,
      quality: 90,
      onFrame: ({ data }) => {
        const file = join(FRAMES, `f${String(this.frames.length).padStart(5, '0')}.jpg`);
        writeFileSync(file, data);
        this.frames.push({ file, at: Date.now() });
      },
    });
    // A pointer moves to each element the walk clicks or points at, so the eye can follow it; the action's code is
    // not shown.
    await this.page.screencast.showActions({ cursor: 'pointer', duration: POINTER, style: { title: 'display: none' } });
  }

  /** Starts a view's clip with its title card. */
  async view({ clip, title, line }: (typeof VIEWS)[number]): Promise<void> {
    this.shown.push({ clip, start: Date.now() });
    this.steps.push({ label: `the title card ${title}: ${line}`, at: Date.now() });
    // The card shows for its duration before the call returns.
    await this.page.screencast.showChapter(title, { description: line, duration: CARD });
    await this.page.waitForTimeout(200);
  }

  /** Marks what the screen shows from now, and holds it that many ms for the eye. */
  async step(label: string, hold: number): Promise<void> {
    this.steps.push({ label, at: Date.now() });
    await this.page.waitForTimeout(hold);
  }

  /** Marks the frame on screen now as the poster of the whole walk. */
  poster(): void {
    this.posterAt = Date.now();
  }

  async stop(): Promise<void> {
    this.end = Date.now();
    await this.page.screencast.stop();
  }

  /** How long the walk ran, in seconds, from the first view's title card. */
  seconds(): number {
    return (this.end - (this.shown[0]?.start ?? this.end)) / 1000;
  }

  /** The frame on screen at a time: the last one that reached the recorder by then. */
  private frameAt(at: number): Frame {
    let found = this.frames[0];
    for (const frame of this.frames) if (frame.at <= at) found = frame;
    if (!found) throw new Error('the recorder received no frame');
    return found;
  }

  /**
   * An ffconcat list of the frames from one time to another, each held until the next one came, which is how long the
   * screen showed it. The concat demuxer does not hold the last entry for its duration, so the last frame is named
   * again; scripts/encode-demo.sh cuts each video at the sum of its list's durations.
   */
  private list(from: number, to: number): string {
    const lines = ['ffconcat version 1.0'];
    this.frames.forEach((frame, index) => {
      const shown = Math.max(frame.at, from);
      const until = Math.min(this.frames[index + 1]?.at ?? to, to);
      if (until > shown) lines.push(`file '${relative(OUT, frame.file)}'`, `duration ${((until - shown) / 1000).toFixed(3)}`);
    });
    const last = lines.at(-2);
    if (lines.length < 3 || !last) throw new Error(`no frame was on screen from ${from} to ${to}`);
    return `${[...lines, last].join('\n')}\n`;
  }

  /**
   * Writes under OUT the list of the whole walk, netatlas-demo, with its poster frame, and the list of each view's clip.
   * scripts/encode-demo.sh makes a video of each list it finds, and a poster of each poster frame.
   */
  write(): void {
    const list = (name: string, from: number, to: number) => writeFileSync(join(OUT, `${name}.ffconcat`), this.list(from, to));
    if (this.shown.length !== VIEWS.length || !this.posterAt) throw new Error(`the walk showed ${this.shown.map((view) => view.clip).join(', ')}, and ${this.posterAt ? 'marked' : 'did not mark'} a poster`);
    const begin = this.shown[0]?.start ?? 0;
    list('netatlas-demo', begin, this.end);
    copyFileSync(this.frameAt(this.posterAt).file, join(OUT, 'netatlas-demo.poster.jpg'));
    this.shown.forEach((view, index) => list(view.clip, view.start, this.shown[index + 1]?.start ?? this.end));
    const seconds = (at: number) => ((at - begin) / 1000).toFixed(1).padStart(5);
    writeFileSync(join(OUT, 'timeline.txt'), [...this.steps.map((step) => `${seconds(step.at)} s  ${step.label}`), `${seconds(this.end)} s  the end`, ''].join('\n'));
  }
}

/** Scrolls an element to the middle of the screen as a person would, slowly enough to follow. */
async function bringIntoView(page: Page, target: Locator): Promise<void> {
  await target.evaluate((element) => element.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await page.waitForTimeout(900);
}

/** Types into a field a key at a time, at a pace the eye can read. */
async function typeInto(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.pressSequentially(text, { delay: 30 });
}

/** The link to a view in the side bar. */
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name, exact: true });

/** The Workloads table of atlas-b. */
const workloadsTable = (page: Page) => page.getByRole('region', { name: 'Workloads of atlas-b', exact: true });

/** The table of the rule for cluster-wide access on atlas-b's Access page, as journey 36 reads it. */
const clusterWideTable = (page: Page) => page.getByRole('region', { name: 'Subjects of subjects-with-open-cluster-wide-access', exact: true });

/** The workload that runs as the account bound cluster-wide, linked to its Access tab from that table. */
const wideClient = (page: Page) => clusterWideTable(page).getByRole('link', { name: 'access-example / wide-client', exact: true });

/** Waits until each view shows what the walk shows of it, so the recording never waits on a loading page. */
async function waitForData(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell').nth(7)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
  await expect(probeEgressLine(page)).toHaveText(PROBE_EGRESS_TEXT, { timeout: PROBE_EGRESS_WAIT });
  await page.goto('/map/atlas-b');
  await expect(page.getByRole('link', { name: /^recommender\b/ })).toContainText('open and vulnerable', { timeout: KUBESCAPE_WAIT });
  // The Internet's line to recommender, through the example Istio route, once netatlas has read the example objects.
  await expect(
    page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }).getByLabel('From Internet to recommender, ways in from outside: shop.example.com/recommend', { exact: true }),
  ).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await page.goto('/traffic/atlas-b');
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  await page.goto('/outbound/atlas-b');
  await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/traffic \/ client\s*\d/, { timeout: FIGURES_WAIT });
  await page.goto('/workloads/atlas-b');
  await expect(rowCells(workloadsTable(page), 'recommender').nth(6)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
  // Calls Kubescape saw comes after the Alerts column.
  await expect(rowCells(workloadsTable(page), 'recommender').nth(9)).toHaveText('1, started late', { timeout: KUBESCAPE_WAIT });
  await page.goto('/workloads/atlas-b/traffic/Deployment/client/behaviour');
  await expect(page.getByRole('region', { name: 'outside-tcp', exact: true }).getByText('/bin/nc', { exact: true })).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await page.goto('/findings/atlas-b');
  await expect(page.getByText('Kubescape · newest scan 14:53')).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await page.goto('/access/atlas-b/findings');
  await expect(wideClient(page)).toBeVisible({ timeout: KUBESCAPE_WAIT });
}

// The example ways in of journey 34, so the Policy map shows the Internet's lines to the workloads a way in reaches,
// journey 08's example of egress the mesh needs, and journey 36's example Roles and bindings, made for the walk and
// deleted after it, also when it fails.
test.beforeAll(async () => {
  // The objects may first have to go: a run stopped before its afterAll. makeMeshEgressObjects deletes its own first.
  test.setTimeout(EXPOSURE_OBJECTS_MS + MAKE_MESH_EGRESS_MS + ACCESS_OBJECTS_MS + 30_000);
  deleteExposureObjects();
  await makeExposureObjects();
  makeMeshEgressObjects();
  deleteAccessObjects();
  makeAccessObjects();
});

test.afterAll(() => {
  test.setTimeout(210_000 + DELETE_MESH_EGRESS_MS + ACCESS_OBJECTS_MS);
  try {
    deleteExposureObjects();
  } finally {
    try {
      deleteMeshEgressObjects();
    } finally {
      deleteAccessObjects();
    }
  }
});

test("the demo: Overview, Policy map and editor, Traffic, Outbound, Workloads with a workload's Behaviour, Findings, and Access with a workload's Access tab", async ({ page }) => {
  await waitForData(page);
  await page.goto('/');
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell').nth(7)).toHaveText('0 · 9');
  const recording = new Recording(page);
  await recording.start();

  // The Overview: both clusters in one table, then what needs attention, the open and vulnerable workload first.
  await recording.view(view('overview'));
  await recording.step('both clusters in one table', 1200);
  await page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell').nth(7).hover();
  await recording.step("atlas-b's critical and high vulnerabilities", 1500);
  const attention = page.getByRole('complementary', { name: 'Needs attention' });
  await attention.getByRole('region', { name: 'Open and vulnerable' }).hover();
  await recording.step('needs attention: the open and vulnerable workload', 1500);
  // The region lists mesh-egress / probe, which waitForData waited for.
  await attention.getByRole('region', { name: 'Egress the mesh needs' }).hover();
  await recording.step('needs attention: the egress the mesh needs, probe cut off from istiod', 1600);

  // The Policy map of atlas-b: recommender is open and vulnerable, and its panel says why and what Kubescape found.
  await nav(page, 'Policy map').click();
  await expect(page.getByText('Choose a cluster to see its map.')).toBeVisible();
  await recording.view(view('policy-map'));
  await page.getByRole('link', { name: 'atlas-b', exact: true }).click();
  const recommender = page.getByRole('link', { name: /^recommender\b/ });
  await expect(recommender).toContainText('open and vulnerable');
  await recording.step("atlas-b's Policy map", 1300);
  await bringIntoView(page, recommender);
  await recording.step('the shop: recommender, open and vulnerable', 1200);
  await recommender.click();
  const findings = page.getByRole('region', { name: 'Findings' });
  await expect(findings).toContainText('Vulnerabilities: 0 critical, 9 high');
  // Choosing a workload opens its panel as a drawer over the right of the page, so the pointer moves to the drawer the
  // click opened, beside its heading rather than over its text, since this frame is the poster of the whole walk.
  const box = await findings.boundingBox();
  await findings.hover({ position: { x: (box?.width ?? 8) - 8, y: 8 } });
  recording.poster();
  await recording.step("recommender's panel: open, with its findings", 2400);

  // probe-egress, the policy the Overview named for keeping probe from istiod, in the editor: the egress rule
  // docs/mesh-egress.md gives for istiod, drafted, reviewed and copied. The policy restricts egress alone, so its calls
  // out are the restricted side; its one rule, to kube-dns, is in the side's box Across the cluster, where the rule for
  // istiod in istio-system goes too.
  await nav(page, 'Policies').click();
  const probeEgress = page.getByRole('region', { name: 'atlas-b' }).getByRole('link', { name: PROBE_POLICY, exact: true });
  await expect(probeEgress).toBeVisible();
  await recording.step("atlas-b's policies", 1000);
  await bringIntoView(page, probeEgress);
  await probeEgress.click();
  await expect(page).toHaveURL(/\/policies\/atlas-b\/mesh-egress\/networkpolicies\/probe-egress$/);
  await recording.step('probe-egress in the editor', 1200);
  await page.getByRole('button', { name: 'Add rule: calls out across the cluster' }).click();
  await page.getByRole('button', { name: /^Pods in chosen namespaces/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Pods in chosen namespaces' });
  await recording.step('a rule for calls out to istiod, typed', 0);
  await typeInto(dialog.getByLabel('Namespace labels'), 'kubernetes.io/metadata.name=istio-system');
  await typeInto(dialog.getByLabel(/^Pod labels/), 'app=istiod');
  await typeInto(dialog.getByLabel(/^Ports/), '15012');
  await page.waitForTimeout(500);
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/^\d+ lines changed, not saved$/)).toBeVisible();
  await recording.step('the draft: the new rule, lines changed, not saved', 1500);
  await page.getByRole('button', { name: 'Review and save' }).click();
  // The pointer leaves the place the button was, where Apply to cluster now is: the walk applies nothing.
  await page.getByText(/^\d+ lines changed, not saved$/).hover();
  await recording.step('Review before saving', 1000);
  await page.getByRole('button', { name: 'Copy YAML' }).click();
  await expect(page.getByText("Copied. Paste it over the policy's file in git.", { exact: true })).toBeVisible();
  await recording.step('Copy YAML: copied, nothing applied', 1200);
  await bringIntoView(page, page.locator('pre').getByText('app: istiod'));
  await recording.step("the YAML's added lines", 1900);

  // The Traffic map of atlas-b: the calls Istio measured, each line drawn around the boxes in its way.
  await nav(page, 'Traffic').click();
  await expect(page).toHaveURL(/\/traffic\/atlas-b$/);
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  await recording.view(view('traffic'));
  // What stands out is a drawer that starts closed: the button opens it, so the list is on the recorded page.
  await page.getByRole('button', { name: 'What stands out', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Traffic no policy covers' })).toBeVisible();
  await recording.step("atlas-b's Traffic map, with what stands out opened", 1800);
  // The drawer lies over the right of the page and stays open until it is closed, so a person closes it to see the
  // whole map before they go on.
  const standsOut = page.locator('[data-drawer]');
  await standsOut.getByRole('button', { name: 'Close panel', exact: true }).click();
  await expect(standsOut).not.toHaveAttribute('data-drawer', 'open');
  await recording.step('what stands out closed, the Traffic map in the whole width', 1200);
  await bringIntoView(page, page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true }).getByText('recommender', { exact: true }));
  await recording.step("the shop and payments: recommender's mark, and the allowed calls nobody made", 1900);

  // Outbound, a page of its own after Traffic in the views column: what leaves atlas-b, the workloads that may call each
  // destination and the ones that do.
  await nav(page, 'Outbound').click();
  await expect(page).toHaveURL(/\/outbound\/atlas-b$/);
  await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/traffic \/ client\s*\d/, { timeout: FIGURES_WAIT });
  await recording.view(view('outbound'));
  await recording.step('what leaves atlas-b', 1000);
  await page.getByRole('row', { name: /^outside-http\.example/ }).hover();
  await recording.step('outside-http.example: who may call it, and who does', 1600);
  await page.getByRole('row', { name: /^Unregistered TLS or TCP traffic/ }).hover();
  await recording.step('the TCP calls Istio cannot name', 1600);

  // Workloads, after Outbound: every workload of atlas-b in one list, then traffic / client's page and its Behaviour
  // tab, where outside-tcp's card shows the program behind the TCP call Outbound could not name.
  await nav(page, 'Workloads').click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b$/);
  await expect(rowCells(workloadsTable(page), 'recommender').nth(6)).toHaveText('0 · 9');
  await recording.view(view('workloads'));
  await recording.step("atlas-b's workloads: their policies, findings and the calls Kubescape saw", 1600);
  const client = workloadsTable(page).getByRole('link', { name: 'client', exact: true });
  await bringIntoView(page, client);
  await client.click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/traffic\/Deployment\/client$/);
  await recording.step("traffic / client's page: its Summary", 1000);
  await page.getByRole('navigation', { name: 'What client shows', exact: true }).getByRole('link', { name: 'Behaviour', exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/traffic\/Deployment\/client\/behaviour$/);
  const outsideTcp = page.getByRole('region', { name: 'outside-tcp', exact: true });
  await expect(outsideTcp).toBeVisible();
  await recording.step("client's Behaviour: what Kubescape saw each container do", 1500);
  await bringIntoView(page, outsideTcp.getByText('/bin/nc', { exact: true }));
  await recording.step('outside-tcp ran nc to 172.18.0.3 on TCP 8078, the call Outbound could not name', 1800);

  // Findings: every workload of atlas-b with what Kubescape found, then recommender's vulnerabilities and failed controls,
  // on the Findings tab of its page, where the table's link leads.
  await nav(page, 'Findings').click();
  await expect(page.getByText('Kubescape · newest scan 14:53')).toBeVisible({ timeout: KUBESCAPE_WAIT });
  await recording.view(view('findings'));
  await recording.step("atlas-b's workloads with what Kubescape found", 1500);
  await page.getByRole('row', { name: /^recommender\b/ }).getByRole('link', { name: 'recommender', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'recommender', level: 2 })).toBeVisible();
  await recording.step("recommender's page: its vulnerabilities", 1900);
  await bringIntoView(page, page.getByRole('heading', { name: 'Failed controls', level: 2 }));
  await recording.step('its failed controls', 2000);

  // Access: the Overview of atlas-b's Roles and bindings, the Findings tab with the account bound cluster-wide to every
  // verb on every resource, and the Access tab of the workload that runs as it.
  await nav(page, 'Access').click();
  await expect(page).toHaveURL(/\/access\/atlas-b$/);
  const accessTabs = page.getByRole('navigation', { name: 'What Access shows', exact: true });
  await expect(page.getByRole('region', { name: 'Subjects with the most danger rules', exact: true })).toBeVisible();
  await recording.view(view('access'));
  await recording.step("atlas-b's rules by grade, and the subjects the most danger rules name", 1500);
  await accessTabs.getByRole('link', { name: 'Findings', exact: true }).click();
  await expect(page).toHaveURL(/\/access\/atlas-b\/findings$/);
  await bringIntoView(page, clusterWideTable(page));
  await recording.step('the rule for cluster-wide access: the account access-example / wide, and the workload that runs as it', 1800);
  await wideClient(page).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/access-example\/Deployment\/wide-client\/access$/);
  await expect(page.getByText('Runs as ServiceAccount access-example / wide', { exact: true })).toBeVisible();
  await recording.step("wide-client's Access tab: the rules that name the account it runs as", 1800);

  await recording.stop();
  recording.write();
  // The whole walk stays under the 90 seconds the site's journeys allow it.
  expect(recording.seconds()).toBeLessThan(90);
});
