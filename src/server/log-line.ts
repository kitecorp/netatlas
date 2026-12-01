// JSON.stringify leaves U+0085, U+2028 and U+2029 as they are, and a log reader may start a line at each, so they are
// escaped too.
const BREAKS_JSON_KEEPS = /[\u0085\u2028\u2029]/g;

/**
 * One log line: `tag`, then `fields` as one JSON object. A field may come from a URL, which Next.js decodes, so it is
 * written as JSON: a newline in one stays escaped and cannot start a line that looks like another.
 */
export function logLine(tag: string, fields: Readonly<Record<string, string | number | null>>): string {
  return `${tag} ${JSON.stringify(fields).replace(BREAKS_JSON_KEEPS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}`;
}
