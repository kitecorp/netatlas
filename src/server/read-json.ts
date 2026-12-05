const TOO_LARGE = 'The request is larger than netatlas takes.';

/**
 * A request's body as UTF-8 text, no more than `maxBytes` of it: a Content-Length over the cap is refused before a byte
 * is read, and a body that runs past it as soon as it does, so no caller can make the server hold a body of any size.
 * A request with no body, or one whose body breaks off, is refused with `malformed`.
 */
export async function readText(request: Request, o: { maxBytes: number; malformed: string }): Promise<{ text: string } | { status: 400 | 413; message: string }> {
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
    // TextDecoder drops a leading byte order mark, as request.json() and request.text() do.
    return { text: new TextDecoder().decode(Buffer.concat(chunks)) };
  } catch {
    return { status: 400, message: o.malformed };
  }
}

/**
 * A request's body as JSON. Only application/json is read, compared without its parameters, and refused with
 * `notJson` otherwise; the body is read by readText, so its cap holds before any JSON is parsed. A body that is not
 * JSON is refused with `malformed`.
 */
export async function readJson(
  request: Request,
  o: { maxBytes: number; notJson: string; malformed: string },
): Promise<{ body: unknown } | { status: 400 | 413 | 415; message: string }> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') return { status: 415, message: o.notJson };
  const read = await readText(request, o);
  if ('status' in read) return read;
  try {
    return { body: JSON.parse(read.text) };
  } catch {
    return { status: 400, message: o.malformed };
  }
}
