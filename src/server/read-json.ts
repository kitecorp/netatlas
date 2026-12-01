const TOO_LARGE = 'The request is larger than netatlas takes.';

/**
 * A request's body as JSON. Only application/json is read, compared without its parameters, and refused with
 * `notJson` otherwise; no more than `maxBytes` of it: a Content-Length over the cap is refused before a byte is read,
 * and a body that runs past it as soon as it does, before any JSON is parsed, so no caller can make the server hold a
 * body of any size. A body that is not JSON is refused with `malformed`.
 */
export async function readJson(
  request: Request,
  o: { maxBytes: number; notJson: string; malformed: string },
): Promise<{ body: unknown } | { status: 400 | 413 | 415; message: string }> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') return { status: 415, message: o.notJson };
  if (Number(request.headers.get('content-length')) > o.maxBytes) return { status: 413, message: TOO_LARGE };
  if (!request.body) return { status: 400, message: o.malformed };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      read += next.value.byteLength;
      if (read > o.maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { status: 413, message: TOO_LARGE };
      }
      chunks.push(next.value);
    }
    // TextDecoder drops a leading byte order mark, as request.json() does.
    return { body: JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) };
  } catch {
    return { status: 400, message: o.malformed };
  }
}
