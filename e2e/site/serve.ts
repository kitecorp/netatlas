// Serves a folder scripts/build-site.sh built, as GitHub Pages serves it: a file by its path, a folder by its
// index.html, and 404 for anything else, so a picture or a font the site lacks fails to load in the journeys instead of
// being answered with a page. It answers a request for a range of bytes with that range, as GitHub Pages does, since a
// browser asks for a video in ranges. It also serves the repository to e2e/social/social.spec.ts. Node runs this file
// as it is (it strips the types), so it needs no build step.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const [folder, port] = process.argv.slice(2);
if (!folder || !port) {
  console.error('usage: node e2e/site/serve.ts <folder of the built site> <port>');
  process.exit(2);
}
const root = resolve(folder);

// The kinds of file the site publishes; anything else is served as bytes.
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
};

createServer(async (request, response) => {
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url ?? '/', 'http://site').pathname);
  } catch {
    // A path that is not well-formed percent-encoding names no file; it is answered, and the server keeps serving.
    response.writeHead(400).end();
    return;
  }
  let file = join(root, path);
  // A path that climbs out of the folder is answered as missing.
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(404).end();
    return;
  }
  let size: number;
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    size = (await stat(file)).size;
  } catch {
    response.writeHead(404).end();
    return;
  }
  const type = types[extname(file)] ?? 'application/octet-stream';
  // One range, bytes=<first>-[<last>], is all a browser asks for; any other form is answered with the whole file.
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  if (range) {
    const first = Number(range[1]);
    const last = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    if (first > last) {
      response.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      return;
    }
    response.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${first}-${last}/${size}`, 'content-length': last - first + 1 });
    createReadStream(file, { start: first, end: last }).pipe(response);
    return;
  }
  response.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size });
  createReadStream(file).pipe(response);
}).listen(Number(port), '127.0.0.1');
