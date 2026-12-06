import { field } from '@/model/is-record';
import type { KubeAnswer, KubeGet } from './kube-get';

/**
 * The page size a list asks for, the most pages one walk of it may take, and, when given, the most bytes of JSON its
 * items may come to and the most items (as mapped) it may hold.
 */
export interface PageLimits {
  readonly pageLimit: number;
  readonly maxPages: number;
  readonly maxBytes?: number;
  readonly maxItems?: number;
}

/**
 * One list read page by page: every item as mapped, with the size of the pages' items as JSON; the answer that kept a
 * page from being read, `later` when that page came after the first of its walk; or why the pages could not be trusted
 * to end, with the bound they passed.
 */
export type PagedList<T = unknown> =
  | { readonly kind: 'items'; readonly items: readonly T[]; readonly bytes: number }
  | { readonly kind: 'answer'; readonly answer: Exclude<KubeAnswer, { type: 'ok' }>; readonly later?: true }
  | { readonly kind: 'not-a-list' | 'repeated' }
  | { readonly kind: 'too-many'; readonly of: 'pages' | 'bytes' | 'items' };

/** Why a list whose page holds no `items` array could not be read, in every source's words alike. */
export const NOT_A_LIST_REASON = "the API server's answer was not a list";

/** What one walk from the first page found; `expired` only when the walk may start again on a later page's 410. */
type Walk<T> = PagedList<T> | { readonly kind: 'expired' };

async function walk<T>(
  get: KubeGet,
  path: string,
  limits: PageLimits,
  signal: AbortSignal | undefined,
  mapPage: (items: readonly unknown[]) => readonly T[],
  mayRestart: boolean,
): Promise<Walk<T>> {
  const first = `${path}${path.includes('?') ? '&' : '?'}limit=${limits.pageLimit}`;
  const items: T[] = [];
  let bytes = 0;
  const tokens = new Set<string>();
  let token: string | undefined;
  do {
    // The tokens come from the server, so a server that never stops handing new ones must not hold the poll for ever.
    if (tokens.size === limits.maxPages) return { kind: 'too-many', of: 'pages' };
    const answer = await get.get(token === undefined ? first : `${first}&continue=${encodeURIComponent(token)}`, signal);
    if (mayRestart && token !== undefined && answer.type === 'status' && answer.status === 410) return { kind: 'expired' };
    // The first page has shown the list is there, so a caller must be able to tell a later page's answer from it.
    if (answer.type !== 'ok') return token === undefined ? { kind: 'answer', answer } : { kind: 'answer', answer, later: true };
    const page = field(answer.body, 'items');
    if (!Array.isArray(page)) return { kind: 'not-a-list' };
    // Each page is mapped as it comes, so the walk holds what the caller keeps, not every object of every page.
    for (const item of mapPage(page)) items.push(item);
    // Counted page by page from what the API server sent, written without spaces as it writes them, so a long list is
    // not written out whole again only to be measured.
    bytes += Buffer.byteLength(JSON.stringify(page));
    // An API server that ignores the page size fills each page up to the answer's own cap, so the page count alone does
    // not bound a walk. Checked after every page, the last one too.
    if (limits.maxBytes !== undefined && bytes > limits.maxBytes) return { kind: 'too-many', of: 'bytes' };
    if (limits.maxItems !== undefined && items.length > limits.maxItems) return { kind: 'too-many', of: 'items' };
    const cont = field(field(answer.body, 'metadata'), 'continue');
    token = typeof cont === 'string' && cont !== '' ? cont : undefined;
    if (token !== undefined && tokens.has(token)) return { kind: 'repeated' };
    if (token !== undefined) tokens.add(token);
  } while (token !== undefined);
  return { kind: 'items', items, bytes };
}

const unmapped = (items: readonly unknown[]): readonly unknown[] => items;

/**
 * Every item of the list at `path`, `limits.pageLimit` a page, each page asked with the token the page before gave and
 * mapped by `mapPage` as it arrives (kept whole without one). `path` holds its own query when it has one; `limit` and
 * `continue` are added after it.
 *
 * A token expires after a few minutes, and the API server then answers 410 for a later page. The pages of one walk are
 * one snapshot of the list, so the walk drops what it gathered and asks once more from the first page, a new snapshot,
 * whose counts start again; a 410 in that second walk is the answer, so two expired tokens in a row do not hold the poll.
 */
export async function pagedList<T = unknown>(
  get: KubeGet,
  path: string,
  limits: PageLimits,
  signal?: AbortSignal,
  mapPage?: (items: readonly unknown[]) => readonly T[],
): Promise<PagedList<T>> {
  // Without a map the items are kept as they came, which is what `T`'s default of unknown says.
  const map = mapPage ?? (unmapped as (items: readonly unknown[]) => readonly T[]);
  const once = await walk(get, path, limits, signal, map, true);
  if (once.kind !== 'expired') return once;
  const again = await walk(get, path, limits, signal, map, false);
  // A walk that may not start again never answers `expired`; the check only narrows the type.
  return again.kind === 'expired' ? { kind: 'answer', answer: { type: 'status', status: 410 }, later: true } : again;
}
