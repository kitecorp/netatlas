import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as signInRoute } from '@/app/api/session/route';
import { answerOf, cookieOf, signInRequest, type Answer } from './session.fixture';
import { safeBack, themeResponse } from './theme';

// Before any module loads: the sign-in route and requireSession read the settings NETATLAS_SETTINGS_FILE names, as the
// server does, so every request below carries a session the real sign-in made.
const server = await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  return serverSettingsFile();
});

let session = '';
beforeAll(async () => {
  session = cookieOf(await signInRoute(signInRequest({ password: server.password() })));
});

// A form can put a person anywhere, so only a path of netatlas's own, with its query, is a place to send them back to.
describe('safeBack', () => {
  it.each<[string, string | null, string]>([
    ['a path with its query', '/map/atlas-b?view=grid&q=cart', '/map/atlas-b?view=grid&q=cart'],
    ['the home page', '/', '/'],
    ['an address that names another host without a scheme', '//evil.example/x', '/'],
    ['an address a backslash turns into another host', '/\\evil.example', '/'],
    ['an address with a scheme and a host', 'https://evil.example/', '/'],
    ['a script address', 'javascript:alert(1)', '/'],
    ['a path that does not start with a slash', 'map/atlas-b', '/'],
    ['an empty value', '', '/'],
    ['no value', null, '/'],
    ['a path with a fragment, which the server never sees from a browser', '/workloads/atlas-b#rows', '/workloads/atlas-b'],
    ['a path with a query', '/workloads?q=api', '/workloads?q=api'],
    ['a path of two parts', '/map/atlas-b', '/map/atlas-b'],
    ['a path whose dot segment stays inside the site', '/a/../workloads', '/workloads'],
    ['a query whose encoded slash is kept as written', '/findings?cluster=atlas-b&q=a%2Fb', '/findings?cluster=atlas-b&q=a%2Fb'],
  ])('gives %s as %s', (_name, raw, expected) => {
    expect(safeBack(raw)).toBe(expected);
  });

  // The address is judged by the path that goes out: a browser reads a Location that starts with two slashes as another
  // host, so dot segments that leave one behind must not get through.
  it.each<[string, string]>([
    ['a dot segment that leaves two slashes', '/.//evil.example'],
    ['two dots that leave two slashes', '/..//evil.example'],
    ['a part and two dots that leave two slashes', '/a/..//evil.example'],
    ['an encoded dot that leaves two slashes', '/%2e//evil.example'],
    ['a dot and a backslash that leave two slashes', '/./\\evil.example'],
  ])('gives the home page for %s', (_name, raw) => {
    expect(safeBack(raw)).toBe('/');
  });

  // A value the URL reader refuses is not a place to go, and it must not stop the form with an error.
  it.each<[string, string]>([
    ['two slashes and nothing else', '//'],
    ['three slashes', '///'],
    ['a slash and a backslash', '/\\'],
    ['two slashes and a host with a space in it', '//a b'],
  ])('gives the home page, and throws nothing, for %s', (_name, raw) => {
    expect(safeBack(raw)).toBe('/');
  });
});

const FORM = 'application/x-www-form-urlencoded';
const LAYOUT = 'netatlas-layout';

/**
 * POST /api/theme as a browser sends the switch's form: from netatlas's own page, with the session's cookie, and with
 * the layout cookie `layout` when the row says the browser holds one. A row changes one part: `body`, a header's
 * value, `fetchSite` (null leaves the header out), `host`, or `signedIn` false for a browser with no session.
 */
function themeRequest(o: { body: string; layout?: string; fetchSite?: string | null; host?: string; signedIn?: boolean }): NextRequest {
  const cookies = [...(o.signedIn === false ? [] : [`netatlas-session=${session}`]), ...(o.layout === undefined ? [] : [`${LAYOUT}=${o.layout}`])];
  const fetchSite = o.fetchSite === undefined ? 'same-origin' : o.fetchSite;
  return new NextRequest('http://localhost:3000/api/theme', {
    method: 'POST',
    headers: {
      host: o.host ?? 'localhost:3000',
      'content-type': FORM,
      ...(fetchSite === null ? {} : { 'sec-fetch-site': fetchSite }),
      ...(cookies.length === 0 ? {} : { cookie: cookies.join('; ') }),
    },
    body: o.body,
  });
}

const answered = async (response: Response) => ({ ...(await answerOf(response)), location: response.headers.get('location') });
const COOKIE_TAIL = '; Path=/; Max-Age=31536000; SameSite=Lax';
const refused = (status: number, message: string): Answer & { location: null } => ({ status, cacheControl: 'no-store', cookies: [], retryAfter: null, body: { message }, location: null });
const FROM_ANOTHER_PAGE = "Change the theme from netatlas's own page.";
const NOT_A_THEME = 'The theme must be dark or white.';

describe('the theme form', () => {
  it('writes the theme into the layout cookie, keeps every other choice in it, and sends the person back to the page they were on', async () => {
    const request = themeRequest({ body: 'theme=white&back=%2Fmap%2Fatlas-b%3Fview%3Dgrid', layout: 'menu=collapsed&view.atlas-b=grid' });
    expect(await answered(await themeResponse(request))).toStrictEqual({
      status: 303,
      cacheControl: 'no-store',
      cookies: [`${LAYOUT}=menu=collapsed&theme=white&legend=expanded&legendFull=collapsed&view.atlas-b=grid${COOKIE_TAIL}`],
      retryAfter: null,
      body: null,
      location: '/map/atlas-b?view=grid',
    });
  });

  // A name that is not a loopback one is reached over https, so the cookie is Secure there, as the session's is.
  it('writes a Secure cookie for a Host name that is not a loopback one, from no cookie at all', async () => {
    const request = themeRequest({ body: 'theme=dark&back=%2F', host: 'netatlas.test' });
    expect(await answered(await themeResponse(request))).toStrictEqual({
      status: 303,
      cacheControl: 'no-store',
      cookies: [`${LAYOUT}=theme=dark&legend=expanded&legendFull=collapsed${COOKIE_TAIL}; Secure`],
      retryAfter: null,
      body: null,
      location: '/',
    });
  });

  // Whatever the form says in back, the answer is a path of netatlas's own: no browser is sent to another site.
  it.each<[string, string, string]>([
    ['another host without a scheme', '%2F%2Fevil.example%2Fx', '/'],
    ['an address with a scheme', 'https%3A%2F%2Fevil.example%2F', '/'],
    ['no back at all', '', '/'],
  ])('sends the person to the home page for back as %s', async (_name, back, location) => {
    const request = themeRequest({ body: `theme=white${back === '' ? '' : `&back=${back}`}` });
    expect((await themeResponse(request)).headers.get('location')).toBe(location);
  });

  // The same holds for a back whose dot segments leave another host behind, and for one the URL reader refuses: the form
  // is still accepted, the theme is written, and the person goes home.
  it.each<[string, string]>([
    ['dot segments that leave two slashes', '/.//evil.example'],
    ['an address the URL reader refuses', '//a b'],
  ])('sends the person home and still writes the theme for a back of %s', async (_name, back) => {
    const request = themeRequest({ body: new URLSearchParams({ theme: 'white', back }).toString() });
    expect(await answered(await themeResponse(request))).toStrictEqual({
      status: 303,
      cacheControl: 'no-store',
      cookies: [`${LAYOUT}=theme=white&legend=expanded&legendFull=collapsed${COOKIE_TAIL}`],
      retryAfter: null,
      body: null,
      location: '/',
    });
  });

  // A page of another site, or of a sibling host, can send a form to this address with the person's session cookie when
  // the cookie is SameSite=Lax or the sites are one site. Only a form from netatlas's own page carries same-origin.
  it.each<[string, string | null]>([
    ['another site', 'cross-site'],
    ['a sibling host', 'same-site'],
    ['a browser that sends no Sec-Fetch-Site', null],
  ])('refuses a form that came from %s with a 403 and writes no cookie', async (_name, fetchSite) => {
    const request = themeRequest({ body: 'theme=white&back=%2F', layout: 'menu=collapsed&view.atlas-b=grid', fetchSite });
    expect(await answered(await themeResponse(request))).toStrictEqual(refused(403, FROM_ANOTHER_PAGE));
  });

  // The edge of the cap: a field the route ignores pads a valid form to the largest size it takes.
  it('takes a form of exactly 4,096 bytes, writes the theme and sends the person back', async () => {
    const head = 'theme=white&back=%2Fworkloads&pad=';
    const body = head + 'x'.repeat(4096 - head.length);
    expect([Buffer.byteLength(body), await answered(await themeResponse(themeRequest({ body })))]).toStrictEqual([
      4096,
      {
        status: 303,
        cacheControl: 'no-store',
        cookies: [`${LAYOUT}=theme=white&legend=expanded&legendFull=collapsed${COOKIE_TAIL}`],
        retryAfter: null,
        body: null,
        location: '/workloads',
      },
    ]);
  });

  it('refuses a body of 4,097 bytes with a 413 and writes no cookie', async () => {
    const head = 'theme=white&back=%2F&pad=';
    const body = head + 'x'.repeat(4097 - head.length);
    expect([Buffer.byteLength(body), await answered(await themeResponse(themeRequest({ body })))]).toStrictEqual([4097, refused(413, 'The request is larger than netatlas takes.')]);
  });

  it.each<[string, string]>([
    ['a theme that is neither', 'theme=blue'],
    ['no theme', 'back=%2F'],
    ['a body that is JSON, not a form', '{"theme":"white"}'],
  ])('refuses %s with a 400 and writes no cookie', async (_name, body) => {
    expect(await answered(await themeResponse(themeRequest({ body })))).toStrictEqual(refused(400, NOT_A_THEME));
  });

  // The session is checked before anything else is read, so a request without one learns nothing about the form.
  it('answers 401 to a form without a session, whatever else it holds', async () => {
    const request = themeRequest({ body: 'theme=white&back=%2Fmap%2Fatlas-b%3Fview%3Dgrid', layout: 'menu=collapsed&view.atlas-b=grid', signedIn: false });
    const answer = await themeResponse(request);
    expect([answer.status, await answer.text()]).toStrictEqual([401, '{"message":"Sign in first."}']);
  });
});
