import { expect, it } from 'vitest';
import { DATA } from './fixtures/findings';
import fortio from './fixtures/kubescape/vulnerabilitymanifests.fortio-few-findings.get.json';
import pause from './fixtures/kubescape/vulnerabilitymanifests.pause-no-findings.get.json';
import wcsNetworkPolicy from './fixtures/kubescape/workloadconfigurationscans.networkpolicy.get.json';
import wcsRec from './fixtures/kubescape/workloadconfigurationscans.shop-recommender.get.json';
import wcssCart from './fixtures/kubescape/workloadconfigurationscansummaries.shop-cart.get.json';
import type { Side } from './findings';
import { configurationSummary, controlRows, controlsFromSummary, failedLine, fixText, matchRows, pathLines, severityList, sideFigure, trimConfigScan, trimManifest, type ControlDetail, type Match, type PathLines } from './findings-details';
import { readConfigSummary, type ConfigSummary, type Counts } from './kubescape';

/** fortio's most severe match, as trimManifest gives it. */
const firstMatch: Match = { id: 'CVE-2026-78661', severity: 'high', package: 'golang.org/x/net', version: 'v0.61.0', fixedIn: ['0.62.0'] };

type FortioMatch = (typeof fortio)['spec']['payload']['matches'][number];

/** fortio's match with this id, as Kubescape wrote it. */
const matchOf = (id: string): FortioMatch[] => fortio.spec.payload.matches.filter((m) => m.vulnerability.id === id);
/** fortio's match with this id, graded `severity` as Kubescape writes a grade (`Critical`, `Negligible`). */
const graded = (id: string, severity: string) => matchOf(id).map((m) => ({ ...m, vulnerability: { ...m.vulnerability, severity } }));
/** The parsed manifest holding only `matches`, in this order (Kubescape's fixture stays as written). */
const withMatches = (matches: readonly unknown[]): unknown => ({ ...fortio, spec: { ...fortio.spec, payload: { ...fortio.spec.payload, matches } } });
/** The parsed object without one key. */
const without = (o: object, key: string): unknown => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

/** The network policy's scan with its one failed control's rules naming these paths, one list per rule. */
function withPaths(...rules: readonly (readonly { readonly failedPath: string; readonly fixPath: string }[])[]): unknown {
  const control = wcsNetworkPolicy.spec.controls['C-0299'];
  const rule = control.rules[0];
  return {
    ...wcsNetworkPolicy,
    spec: {
      ...wcsNetworkPolicy.spec,
      controls: { ...wcsNetworkPolicy.spec.controls, 'C-0299': { ...control, rules: rules.map((paths) => ({ ...rule, paths: paths.map((p) => ({ ...p, fixPathValue: '', fixCommand: '' })) })) } },
    },
  };
}

/** A summary as readConfigSummary gives it; the fixture reads whole (kubescape.test.ts pins it). */
function summaryOf(item: unknown): ConfigSummary {
  const r = readConfigSummary(item);
  if (r.kind !== 'read') throw new Error(`the summary reads as ${r.kind}`);
  return r.value;
}
const cartSummary = summaryOf(wcssCart);

it('trims an image list to its matches, most severe first, CVE numbers in order', () => {
  const t = trimManifest(fortio);
  expect(t.kind === 'read' && [t.matches.map((m) => m.id), t.matches[0], t.matches[11]]).toStrictEqual([
    ['CVE-2026-78661', 'CVE-2026-97033', 'CVE-2026-97034', 'CVE-2026-97035', 'CVE-2026-97036', 'CVE-2026-97037', 'CVE-2026-97038', 'CVE-2026-97039', 'CVE-2026-97043', 'CVE-2026-97045', 'CVE-2026-97054', 'CVE-2026-111943'],
    { id: 'CVE-2026-78661', severity: 'high', package: 'golang.org/x/net', version: 'v0.61.0', fixedIn: ['0.62.0'] },
    { id: 'CVE-2026-111943', severity: 'medium', package: 'stdlib', version: 'go1.26.9', fixedIn: ['1.26.10', '1.27.3'] }]);
});
it.each<[string, unknown, unknown]>([
  ['an image with no finding', pause, { kind: 'read', matches: [] }],
  ['no list of matches', {}, { kind: 'unreadable', reason: 'it has no list of matches' }],
  // fortio holds High and Medium only, so five of its matches are regraded, given out of order.
  [
    "every grade in its place, Kubescape's grades below low as other",
    withMatches([...graded('CVE-2026-78661', 'Negligible'), ...graded('CVE-2026-97045', 'Low'), ...matchOf('CVE-2026-97033'), ...graded('CVE-2026-97054', 'Critical'), ...matchOf('CVE-2026-111943')]),
    {
      kind: 'read',
      matches: [
        { id: 'CVE-2026-97054', severity: 'critical', package: 'stdlib', version: 'go1.26.9', fixedIn: ['1.26.11', '1.27.4'] },
        { id: 'CVE-2026-97033', severity: 'high', package: 'stdlib', version: 'go1.26.9', fixedIn: ['1.26.11', '1.27.4'] },
        { id: 'CVE-2026-111943', severity: 'medium', package: 'stdlib', version: 'go1.26.9', fixedIn: ['1.26.10', '1.27.3'] },
        { id: 'CVE-2026-97045', severity: 'low', package: 'golang.org/x/net', version: 'v0.61.0', fixedIn: ['0.62.0'] },
        { id: 'CVE-2026-78661', severity: 'other', package: 'golang.org/x/net', version: 'v0.61.0', fixedIn: ['0.62.0'] },
      ],
    },
  ],
  // Only the state says a fix is out: the versions are left as written, so a reader that went by them would show one.
  [
    'a fix whose state is not fixed has no versions',
    withMatches(matchOf('CVE-2026-78661').map((m) => ({ ...m, vulnerability: { ...m.vulnerability, fix: { ...m.vulnerability.fix, state: 'not-fixed' } } }))),
    { kind: 'read', matches: [{ id: 'CVE-2026-78661', severity: 'high', package: 'golang.org/x/net', version: 'v0.61.0', fixedIn: null }] },
  ],
  // CVE-2026-111943 is match 9 in Kubescape's order; the other eleven are whole, and are not shown as the whole list.
  [
    'a match without its package makes the whole list unreadable',
    withMatches(fortio.spec.payload.matches.map((m) => (m.vulnerability.id === 'CVE-2026-111943' ? { ...m, artifact: without(m.artifact, 'name') } : m))),
    { kind: 'unreadable', reason: 'its match 9 has no vulnerability.id, vulnerability.severity, artifact.name or artifact.version' },
  ],
])('trimManifest %#: %s', (_n, body, expected) => expect(trimManifest(body)).toStrictEqual(expected));
it.each<[string, Match, string]>([
  ['the fix versions', { id: 'CVE-2026-111943', severity: 'medium', package: 'stdlib', version: 'go1.26.9', fixedIn: ['1.26.10', '1.27.3'] }, '1.26.10, 1.27.3'],
  ['not fixed for a match without a fix', { ...firstMatch, fixedIn: null }, 'not fixed'],
  // A fix Kubescape calls fixed but lists no version for: the cell says so rather than standing empty.
  ['that a fix names no version', { ...firstMatch, fixedIn: [] }, 'fixed, version not given'],
])('fixed in %#: says %s', (_n, m, expected) => expect(fixText(m)).toBe(expected));

it('keeps the failed controls of a full scan, with names, paths and links', () => {
  const t = trimConfigScan(wcsRec);
  // The last item: every failed control, most severe first, then by id, as an image's matches are.
  expect(t.kind === 'read' && [t.failed.length, t.failed.filter((c) => c.severity === 'high').map((c) => c.id), t.failed[0], t.failed.find((c) => c.id === 'C-0236')?.paths, t.failed.find((c) => c.id === 'C-0211')?.paths.length, t.failed.map((c) => c.id)]).toStrictEqual([
    25, ['C-0004', 'C-0009', 'C-0050', 'C-0211', 'C-0236', 'C-0237', 'C-0261', 'C-0270', 'C-0271'],
    { id: 'C-0004', name: 'Resources memory limit and request', severity: 'high', paths: ['spec.template.spec.containers[0].resources.limits.memory', 'spec.template.spec.containers[0].resources.requests.memory'], href: 'https://kubescape.io/docs/controls/c-0004/' },
    [], 10,
    ['C-0004', 'C-0009', 'C-0050', 'C-0211', 'C-0236', 'C-0237', 'C-0261', 'C-0270', 'C-0271', 'C-0013', 'C-0016', 'C-0030', 'C-0034', 'C-0055', 'C-0056', 'C-0190', 'C-0210', 'C-0234', 'C-0260', 'C-0017', 'C-0018', 'C-0076', 'C-0077', 'C-0268', 'C-0269']]);
});
// The network policy's scan as stored, then with its failed control's rules naming paths (every path
// in recommender's scan is a fix path, so these rows are where a failed path is shown), then without
// its controls.
it.each<[string, unknown, unknown]>([
  [
    'a control without a page of its own gets its link too',
    wcsNetworkPolicy,
    { kind: 'read', failed: [{ id: 'C-0299', name: 'Dangling NetworkPolicy', severity: 'medium', paths: [], href: 'https://kubescape.io/docs/controls/c-0299/' }] },
  ],
  [
    'the fix path, else the failed path, as written',
    withPaths([{ failedPath: '', fixPath: 'spec.podSelector.matchLabels' }, { failedPath: 'spec.ingress[0].from[0].podSelector', fixPath: '' }]),
    { kind: 'read', failed: [{ id: 'C-0299', name: 'Dangling NetworkPolicy', severity: 'medium', paths: ['spec.podSelector.matchLabels', 'spec.ingress[0].from[0].podSelector'], href: 'https://kubescape.io/docs/controls/c-0299/' }] },
  ],
  [
    'a path two rules name, once',
    withPaths([{ failedPath: '', fixPath: 'spec.podSelector.matchLabels' }], [{ failedPath: '', fixPath: 'spec.podSelector.matchLabels' }]),
    { kind: 'read', failed: [{ id: 'C-0299', name: 'Dangling NetworkPolicy', severity: 'medium', paths: ['spec.podSelector.matchLabels'], href: 'https://kubescape.io/docs/controls/c-0299/' }] },
  ],
  ['a scan without its controls', { ...wcsNetworkPolicy, spec: without(wcsNetworkPolicy.spec, 'controls') }, { kind: 'unreadable', reason: 'it has no spec.controls' }],
])('trimConfigScan %#: %s', (_n, body, expected) => expect(trimConfigScan(body)).toStrictEqual(expected));
// The paths held back are the ones `more` opens, so with three paths the third is held, not lost.
it.each<[string, string[], PathLines]>([
  ['none', [], { shown: ['no path to fix given'], held: [], more: null }],
  ['two', ['a', 'b'], { shown: ['a', 'b'], held: [], more: null }],
  ['three, one more path', ['a', 'b', 'c'], { shown: ['a', 'b'], held: ['c'], more: '1 more path' }],
  ['ten', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], { shown: ['a', 'b'], held: ['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], more: '8 more paths' }],
])('path lines %#: %s', (_n, paths, expected) => expect(pathLines(paths)).toStrictEqual(expected));
// The last item: the first three, by severity and then id, as a full scan's failed controls are (the summary keeps them by id).
it('lists a summary\'s failed controls when the full scan is not stored', () => expect([controlsFromSummary(cartSummary).length, controlsFromSummary(cartSummary)[0], controlsFromSummary(cartSummary).slice(0, 3).map((c) => c.id)]).toStrictEqual(
  [22, { id: 'C-0004', name: null, severity: 'high', paths: [], href: 'https://kubescape.io/docs/controls/c-0004/' }, ['C-0004', 'C-0009', 'C-0050']]));

// A workload's page: its figures' and lines' words, its failed controls split, its image lists filtered.
it.each<[string, Counts, string]>([
  ["recommender's own containers", { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, '9 high, 3 medium'],
  ['every grade, most severe first', { critical: 1, high: 2, medium: 3, low: 4, other: 5 }, '1 critical, 2 high, 3 medium, 4 low, 5 other'],
  ['none above 0', { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, 'none'],
])('severity list %#: %s', (_n, counts, expected) => expect(severityList(counts)).toBe(expected));
it.each<[string, Counts, string]>([
  ["recommender's controls", { critical: 0, high: 9, medium: 10, low: 6, other: 0 }, '25 failed: 9 high, 10 medium, 6 low'],
  // Nothing to list after the count, so the line ends at it.
  ['none failed', { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, '0 failed'],
])('failed line %#: %s', (_n, counts, expected) => expect(failedLine(counts)).toBe(expected));
// A figure stands out while its side holds anything critical or high.
it.each<[string, Side, { value: string; list: string | null; severe: boolean }]>([
  ["recommender's vulnerabilities", { kind: 'counts', counts: { critical: 0, high: 9, medium: 3, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z' }, { value: '12', list: '9 high, 3 medium', severe: true }],
  ['a critical alone', { kind: 'counts', counts: { critical: 1, high: 0, medium: 0, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z' }, { value: '1', list: '1 critical', severe: true }],
  ['a real zero', { kind: 'counts', counts: { critical: 0, high: 0, medium: 0, low: 0, other: 0 }, scannedAt: '2026-11-28T13:53:22.000Z' }, { value: '0', list: 'none', severe: false }],
  ['below high only', { kind: 'counts', counts: { critical: 0, high: 0, medium: 2, low: 1, other: 4 }, scannedAt: '2026-11-28T13:53:22.000Z' }, { value: '7', list: '2 medium, 1 low, 4 other', severe: false }],
  ['not scanned', { kind: 'not-scanned' }, { value: 'not scanned', list: null, severe: false }],
  ['cannot read', { kind: 'cannot-read' }, { value: 'cannot read', list: null, severe: false }],
])('side figure %#: %s', (_n, side, expected) => expect(sideFigure(side)).toStrictEqual(expected));

const control = (id: string, severity: ControlDetail['severity']): ControlDetail => ({ id, name: null, severity, paths: [], href: `https://kubescape.io/docs/controls/${id.toLowerCase()}/` });
const recFailed = ((t) => (t.kind === 'read' ? t.failed : []))(trimConfigScan(wcsRec));
it.each<[string, readonly ControlDetail[], [string[], number, string | null]]>([
  ["recommender's full scan", recFailed, [['C-0004', 'C-0009', 'C-0050', 'C-0211', 'C-0236', 'C-0237', 'C-0261', 'C-0270', 'C-0271'], 16, 'Show the other 16: 10 medium, 6 low']],
  ["cart's summary", controlsFromSummary(cartSummary), [['C-0004', 'C-0009', 'C-0050', 'C-0211', 'C-0236', 'C-0261', 'C-0270', 'C-0271'], 14, 'Show the other 14: 8 medium, 6 low']],
  ['a critical shown, an other kept back', [control('C-0001', 'critical'), control('C-0002', 'other')], [['C-0001'], 1, 'Show the other 1: 1 other']],
  ['nothing to keep back', [control('C-0001', 'high')], [['C-0001'], 0, null]],
])('control rows %#: %s', (_n, failed, expected) => {
  const r = controlRows(failed);
  expect([r.shown.map((c) => c.id), r.rest.length, r.more]).toStrictEqual(expected);
});

const notFixed: Match = { id: 'CVE-2026-1', severity: 'critical', package: 'openssl', version: '3.0.0', fixedIn: null };
const noVersion: Match = { id: 'CVE-2026-2', severity: 'low', package: 'zlib', version: '1.3', fixedIn: [] };
it.each<[string, readonly Match[], boolean, [string[], string]]>([
  ['every match', [notFixed, firstMatch, noVersion], false, [['CVE-2026-1', 'CVE-2026-78661', 'CVE-2026-2'], '3 of 3, most severe first']],
  // A fix that names no version is still a fix.
  ['those with a fix', [notFixed, firstMatch, noVersion], true, [['CVE-2026-78661', 'CVE-2026-2'], '2 of 3, most severe first']],
  ['none with a fix', [notFixed], true, [[], '0 of 1, most severe first']],
])('match rows %#: %s', (_n, matches, fixedOnly, expected) => {
  const r = matchRows(matches, fixedOnly);
  expect([r.rows.map((m) => m.id), r.line]).toStrictEqual(expected);
});

it.each<[string, { namespace: string; name: string }, string | null]>([
  ["cart's record", { namespace: 'shop', name: 'deployment-cart' }, 'cart'],
  ['a record not read', { namespace: 'shop', name: 'deployment-frontend' }, null],
])('configuration summary %#: %s', (_n, ref, expected) => expect(configurationSummary(DATA, ref)?.subject.name ?? null).toBe(expected));
