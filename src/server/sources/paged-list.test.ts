import { expect, it } from 'vitest';
import { field } from '@/model/is-record';
import type { KubeAnswer, KubeGet } from './kube-get';
import { type PageLimits, type PagedList, pagedList } from './paged-list';

const LIMITS: PageLimits = { pageLimit: 2, maxPages: 3 };
const PATH = '/api/v1/namespaces/kubescape/pods?labelSelector=x';
/** The first page of PATH, and the page after a token. */
const FIRST = `${PATH}&limit=2`;
const AFTER = (token: string) => `${FIRST}&continue=${token}`;

const A = { name: 'a' };
const B = { name: 'b' };
const C = { name: 'c' };
const D = { name: 'd' };

/** A list answer holding `items`, with the token of the page after it when there is one. */
const page = (items: unknown, next?: string): KubeAnswer => ({ type: 'ok', status: 200, body: { items, metadata: next === undefined ? {} : { continue: next } } });
const status = (s: number): KubeAnswer => ({ type: 'status', status: s });

/**
 * A fake API server: each path answers from its list in turn, the first ask with the first answer and the next with the
 * next, the last answer from then on. A list asked again from its first page is a new snapshot, so the same path may
 * answer another page the second time. Every path asked is kept, in order.
 */
function server(answers: Readonly<Record<string, readonly KubeAnswer[]>>) {
  const asked: string[] = [];
  const get: KubeGet = {
    get: async (path) => {
      const turn = asked.filter((p) => p === path).length;
      asked.push(path);
      const list = answers[path];
      return list?.[Math.min(turn, list.length - 1)] ?? { type: 'failed', reason: `the fake has no answer for ${path}` };
    },
  };
  return { get, asked };
}

async function walk<T = unknown>(
  answers: Readonly<Record<string, readonly KubeAnswer[]>>,
  path = PATH,
  limits: PageLimits = LIMITS,
  mapPage?: (items: readonly unknown[]) => readonly T[],
): Promise<{ result: PagedList<T>; asked: string[] }> {
  const fake = server(answers);
  return { result: await pagedList(fake.get, path, limits, undefined, mapPage), asked: fake.asked };
}

// The size of a page's items as JSON: [{"name":"a"},{"name":"b"}] is 27 bytes.
it('one page with no token is its items and their size', async () => {
  expect(await walk({ [FIRST]: [page([A, B])] })).toStrictEqual({ result: { kind: 'items', items: [A, B], bytes: 27 }, asked: [FIRST] });
});

it('a path with no query of its own gets the limit as its query', async () => {
  const { asked } = await walk({ '/apis/x/v1/things?limit=2': [page([A])] }, '/apis/x/v1/things');

  expect(asked).toStrictEqual(['/apis/x/v1/things?limit=2']);
});

it('two pages are their items in order, the second asked with the first one\'s token encoded', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't 1')], [AFTER('t%201')]: [page([C])] })).toStrictEqual({
    result: { kind: 'items', items: [A, B, C], bytes: 41 },
    asked: [FIRST, AFTER('t%201')],
  });
});

// A token expires while a long list is walked: the list is asked again from its first page, a new snapshot, and nothing
// of the first one is kept.
it('a page that answers 410 after the first starts the list again from its first page, keeping nothing of the first try', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't1'), page([A, C, D])], [AFTER('t1')]: [status(410)] })).toStrictEqual({
    result: { kind: 'items', items: [A, C, D], bytes: 40 },
    asked: [FIRST, AFTER('t1'), FIRST],
  });
});

it('a second 410 is the answer, after the list was asked again once', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't1'), page([A, B], 't2')], [AFTER('t1')]: [status(410)], [AFTER('t2')]: [status(410)] })).toStrictEqual({
    result: { kind: 'answer', answer: { type: 'status', status: 410 }, later: true },
    asked: [FIRST, AFTER('t1'), FIRST, AFTER('t2')],
  });
});

it('a 410 on the first page is the answer, with no second try', async () => {
  expect(await walk({ [FIRST]: [status(410)] })).toStrictEqual({ result: { kind: 'answer', answer: { type: 'status', status: 410 } }, asked: [FIRST] });
});

it.each<[string, KubeAnswer]>([
  ['a status', status(500)],
  ['a failure', { type: 'failed', reason: 'the API server did not answer in 10 s' }],
  ['an answer too large', { type: 'too-large' }],
])('a first page that answers %s is that answer', async (_case, answer) => {
  expect(await walk({ [FIRST]: [answer] })).toStrictEqual({ result: { kind: 'answer', answer }, asked: [FIRST] });
});

// The first page has already shown the list there, so a caller must not read a later page's answer as a list that is
// missing: a 404 there fails the walk, it does not say the namespace is gone.
it('a later page that fails is that answer, and nothing of the pages before it', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't1')], [AFTER('t1')]: [status(500)] })).toStrictEqual({
    result: { kind: 'answer', answer: { type: 'status', status: 500 }, later: true },
    asked: [FIRST, AFTER('t1')],
  });
});

it('a page that hands back the token the page before gave is a repeated page', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't1')], [AFTER('t1')]: [page([C], 't1')] })).toStrictEqual({ result: { kind: 'repeated' }, asked: [FIRST, AFTER('t1')] });
});

it('a fourth page, when three are the most, is too many pages, after three paths asked', async () => {
  expect(await walk({ [FIRST]: [page([A, B], 't1')], [AFTER('t1')]: [page([C, D], 't2')], [AFTER('t2')]: [page([A, B], 't3')] })).toStrictEqual({
    result: { kind: 'too-many', of: 'pages' },
    asked: [FIRST, AFTER('t1'), AFTER('t2')],
  });
});

/** The two pages of A, B and C, 27 and 14 bytes of JSON: 41 in all. */
const TWO_PAGES = { [FIRST]: [page([A, B], 't1')], [AFTER('t1')]: [page([C])] };

// A walk keeps what the caller maps each page to, so the objects of a page are not held past it; the bytes are still
// those of the page as the API server sent it.
it('each page is mapped as it arrives, and the walk keeps what the map gives', async () => {
  const seen: number[] = [];
  const { result } = await walk(TWO_PAGES, PATH, LIMITS, (items) => {
    seen.push(items.length);
    return items.map((item) => field(item, 'name'));
  });

  expect([result, seen]).toStrictEqual([{ kind: 'items', items: ['a', 'b', 'c'], bytes: 41 }, [2, 1]]);
});

// An API server that ignores the page size can fill each page up to the answer's own limit, so a walk also stops at
// the most bytes and the most items, each checked after the page that passes it.
it.each<[string, PageLimits, PagedList]>([
  ['more than the most bytes are too many bytes, after the page that passed it', { ...LIMITS, maxBytes: 40 }, { kind: 'too-many', of: 'bytes' }],
  ['the most bytes exactly are read', { ...LIMITS, maxBytes: 41 }, { kind: 'items', items: [A, B, C], bytes: 41 }],
])('pages whose items come to %s', async (_case, limits, result) => {
  expect(await walk(TWO_PAGES, PATH, limits)).toStrictEqual({ result, asked: [FIRST, AFTER('t1')] });
});

it.each<[string, PageLimits, PagedList]>([
  ['more than the most items are too many items, after the page that passed it', { ...LIMITS, maxItems: 2 }, { kind: 'too-many', of: 'items' }],
  ['the most items exactly are read', { ...LIMITS, maxItems: 3 }, { kind: 'items', items: [A, B, C], bytes: 41 }],
])('pages that hold %s', async (_case, limits, result) => {
  expect(await walk(TWO_PAGES, PATH, limits)).toStrictEqual({ result, asked: [FIRST, AFTER('t1')] });
});

it('a page whose items are not a list is not a list', async () => {
  expect(await walk({ [FIRST]: [page('x')] })).toStrictEqual({ result: { kind: 'not-a-list' }, asked: [FIRST] });
});
