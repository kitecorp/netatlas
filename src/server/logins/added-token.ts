import type { User } from '@kubernetes/client-node';
import { bearerHeader } from '../secret-file';
import type { Authenticator } from './token-file';

type RequestOptions = Parameters<Authenticator['applyAuthentication']>[1];

export const ADDED_PROVIDER = 'netatlas-added';

/**
 * Sends the token netatlas holds for a cluster added on the page, asked for at each request: the renewal swaps a new
 * token in while the cluster's KubeConfig stays the same, so a header kept from the first request would go stale. The
 * user names only the cluster, never a token. bearerHeader refuses a token no header can carry, because the HTTP
 * client's own error would quote it.
 */
export class AddedTokenAuthenticator implements Authenticator {
  constructor(private readonly heldToken: (cluster: string) => string | undefined) {}

  isAuthProvider(user: User): boolean {
    return user.authProvider?.name === ADDED_PROVIDER;
  }

  async applyAuthentication(user: User, opts: RequestOptions): Promise<void> {
    const { cluster }: { cluster: string } = user.authProvider.config;
    const token = this.heldToken(cluster);
    if (token === undefined) throw new Error(`netatlas holds no token for ${cluster}`);
    opts.headers = { ...opts.headers, Authorization: bearerHeader(token) };
  }
}
