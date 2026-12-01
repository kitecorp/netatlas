import { readFileSync } from 'node:fs';
import { UNCARRIABLE_TOKEN_CODE } from '@/model/status';

const REREAD_AFTER_MS = 60_000;

/** A file's text with its white space taken off at both ends: a token saved with a trailing newline would break the Authorization header. */
const trimmed = (file: string): string => file.trim();

/** U+FEFF, which a file saved as "UTF-8 with BOM" starts with; Node's utf8 reading keeps it in the text. */
const BYTE_ORDER_MARK = '\uFEFF';

/**
 * A password file's text without one byte order mark at its start and without one final line end (`\n` or `\r\n`),
 * and nothing else taken off. A Windows editor or PowerShell (5.1's -Encoding UTF8) writes the mark, and kubectl create
 * secret --from-file and helm --set-file keep the line end a file ends with; nobody types either, so neither is part of
 * the password. A space the person gave at either end is, and the chart's validate.yaml counts login.password the same
 * way.
 */
export function passwordText(file: string): string {
  const text = file.startsWith(BYTE_ORDER_MARK) ? file.slice(BYTE_ORDER_MARK.length) : file;
  if (text.endsWith('\r\n')) return text.slice(0, -2);
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

/**
 * Reads a file the chart mounts from a Secret, as `textOf` takes it from the file's text: trimmed unless a caller
 * gives another rule. Each reader keeps what it read per path and reads the file again once 60 s have passed by its
 * own clock, so a rotated Secret takes effect without a restart. The cache belongs to the reader, never to the module,
 * so each client keeps its own.
 */
export function secretFileReader(now: () => Date = () => new Date(), textOf: (file: string) => string = trimmed): (path: string) => string {
  const cache = new Map<string, { text: string; readAt: number }>();
  return (path) => {
    const at = now().getTime();
    let cached = cache.get(path);
    if (!cached || at - cached.readAt > REREAD_AFTER_MS) {
      // A run-time path: the comment stops Turbopack tracing it, which would copy the project into the build.
      cached = { text: textOf(readFileSync(/* turbopackIgnore: true */ path, 'utf8')), readAt: at };
      cache.set(path, cached);
    }
    return cached.text;
  };
}

/**
 * What an Authorization header can carry: visible ASCII, no space or control character. Anything else
 * fails inside the HTTP client, whose error quotes the header, credential and all (fetch's
 * `Headers.append: "<value>" is an invalid header value`).
 */
export const TOKEN_CHARACTERS = /^[\x21-\x7e]+$/;

/** Why a token read from a file cannot be sent; it names neither the token nor the file. */
export const UNCARRIABLE_TOKEN = 'the token file holds a character an Authorization header cannot carry';

/**
 * `Bearer <token>`, or a throw that names neither the token nor its file when no header can carry the
 * token. An empty file is sent as it was, so the server's 401 says what is wrong.
 */
export function bearerHeader(token: string): string {
  if (token !== '' && !TOKEN_CHARACTERS.test(token)) throw Object.assign(new Error(UNCARRIABLE_TOKEN), { code: UNCARRIABLE_TOKEN_CODE });
  return `Bearer ${token}`;
}
