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

/** How often a line of counts is written, while anything was counted. */
const COUNTS_EVERY_MS = 60_000;

/**
 * A counter of `kinds` whose counts `log` gets as one line, `tag` and each kind's count in the order of `kinds`, once a
 * minute while anything was counted; the counts then start again from 0. Only how often goes in the line, never what
 * was counted, which comes from a request. Its timer does not keep the process running.
 */
export function countsEachMinute<K extends string>(tag: string, kinds: readonly K[], log: (line: string) => void): (kind: K) => void {
  const counts = new Map<K, number>(kinds.map((kind) => [kind, 0]));
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (kind) => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      log(logLine(tag, Object.fromEntries(counts)));
      for (const k of kinds) counts.set(k, 0);
      timer = undefined;
    }, COUNTS_EVERY_MS);
    timer.unref();
  };
}
