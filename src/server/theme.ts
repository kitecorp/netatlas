import type { NextRequest } from 'next/server';
import { COOKIE, cookieLine, isTheme, parseChoices, withTheme, writeChoices } from '@/model/layout-choices';
import { cookiesSecure } from './hosts';
import { readText } from './read-json';
import { NO_STORE, refusal } from './refusal';
import { requireSession } from './signed-in';

/** The sign-in's own cap: a theme and a page's address never come near it. */
const THEME_MAX_BYTES = 4096;
const FROM_ANOTHER_PAGE = "Change the theme from netatlas's own page.";
const NOT_A_THEME = 'The theme must be dark or white.';
// Never served: only the origin of an address read against it tells whether `back` stayed on this site.
const OWN_ORIGIN = 'http://netatlas.invalid';

/** A path a browser keeps on this site: one slash, then neither another slash nor a backslash, which would name a host. */
const OWN_PATH = /^\/(?![/\\])/;

/**
 * The address a form's `back` may send the person to: a path of this site with its query, or `/`. The path that goes
 * out is what is judged, not the value that came in: the URL reader resolves dot segments, so `/.//host` reads as this
 * site and still gives back `//host`, which a browser takes as another host. A value the URL reader refuses (`//`,
 * `//a b`) gives `/` as well, so the form never answers 500. The answer is a path, never a whole address, so a proxy in
 * front that changes the scheme or the host changes nothing here.
 */
export function safeBack(raw: string | null): string {
  if (raw === null || !raw.startsWith('/') || !URL.canParse(raw, OWN_ORIGIN)) return '/';
  const url = new URL(raw, OWN_ORIGIN);
  const back = url.pathname + url.search;
  return url.origin === OWN_ORIGIN && OWN_PATH.test(back) ? back : '/';
}

/**
 * POST /api/theme, the theme switch's form where the page runs no script: writes the theme into the layout cookie,
 * keeping every other choice in it, and sends the person back with a 303 to the page they were on.
 *
 * A form needs no preflight, unlike the JSON every other route reads. SameSite keeps a page of another site from
 * sending one with the session: netatlas's own session cookie is Strict (sign-in.ts), and the identity proxy's is Lax
 * (the chart's proxy flags), which a browser sends to another site only on a GET it navigates to. A page of a sibling
 * host is the same site to both cookies, though, so its form would carry the session. Every current browser sends
 * `Sec-Fetch-Site`, and only a form from netatlas's own page carries `same-origin`; a sibling host's carries
 * `same-site`, and a request without the header is refused too. The session comes first, and its 401 is
 * requireSession's own, as on every session route.
 */
export async function themeResponse(request: NextRequest): Promise<Response> {
  const signedIn = await requireSession(request);
  if (signedIn instanceof Response) return signedIn;
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return refusal(403, FROM_ANOTHER_PAGE);
  const read = await readText(request, { maxBytes: THEME_MAX_BYTES, malformed: NOT_A_THEME });
  if ('status' in read) return refusal(read.status, read.message);
  const form = new URLSearchParams(read.text);
  const theme = form.get('theme');
  if (!isTheme(theme)) return refusal(400, NOT_A_THEME);
  // request.cookies is the reader cookies() uses, so the form reads the layout cookie as the pages do.
  const choices = withTheme(parseChoices(request.cookies.get(COOKIE)?.value), theme);
  return new Response(null, {
    status: 303,
    headers: { ...NO_STORE, Location: safeBack(form.get('back')), 'Set-Cookie': cookieLine(writeChoices(choices), cookiesSecure(request)) },
  });
}
