import { cookies } from 'next/headers';
import { COOKIE, type LayoutChoices, parseChoices } from '@/model/layout-choices';

/**
 * The layout choices the request's cookie holds, so the server renders the menu, the legend, the groups and the view
 * as the person left them, at the first paint. Reading the cookie makes the page render per request.
 */
export async function readLayoutChoices(): Promise<LayoutChoices> {
  return parseChoices((await cookies()).get(COOKIE)?.value);
}
