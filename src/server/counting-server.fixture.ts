import { createServer } from 'node:http';

/**
 * A server on `host` that counts the connections it takes and answers none in a way a client can use: it speaks no TLS,
 * and it drops a proxy's CONNECT, so each request to it fails after it connected. A row reads only the count, which is
 * final once the request has failed, because the failure comes after the connection.
 */
export async function countingServer(host: string): Promise<{ port: number; connections: () => number; close: () => Promise<void> }> {
  let connections = 0;
  const server = createServer();
  server.on('connection', () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    port: (server.address() as { port: number }).port,
    connections: () => connections,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
