/**
 * The header of every answer that says who asked or what they may do: no cache may keep one, the browser's or a
 * proxy's, or a later request would get an answer meant for another person or another moment.
 */
export const NO_STORE = { 'Cache-Control': 'no-store' };

/** A route's refusal: its reason as `{ message }`, kept by no cache, with any header the refusal needs beside it. */
export const refusal = (status: number, message: string, headers: Record<string, string> = {}): Response => Response.json({ message }, { status, headers: { ...NO_STORE, ...headers } });
