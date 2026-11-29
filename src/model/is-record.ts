/** Whether a parsed JSON or YAML value is a mapping, rather than a list, a scalar or null. */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The value under `key` when `v` is a mapping, else undefined, so a chain of reads never throws on a missing level. */
export const field = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined);

/** A value that is a non-empty string, else undefined. */
export const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
