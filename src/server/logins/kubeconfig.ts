import type { AgentOptions } from 'node:https';
import { KubeConfig, type Cluster, type DispatcherOptions, type User } from '@kubernetes/client-node';
import { addressRefusal, checkedLookup } from '../addresses';
import type { Paste } from '../paste';
import type { ClusterConfig } from '../registry';
import { ADDED_PROVIDER, AddedTokenAuthenticator } from './added-token';
import { EKS_PROVIDER, EksAuthenticator, type EksDeps } from './eks-authenticator';
import { TOKEN_FILE_PROVIDER, TokenFileAuthenticator, type Authenticator } from './token-file';

/** A remote cluster's server and CA, as the registry gives them. */
function remoteCluster(c: ClusterConfig): Cluster {
  const ca = c.ca && ('file' in c.ca ? { caFile: c.ca.file } : { caData: c.ca.data });
  return { name: c.name, server: c.server ?? '', ...ca, skipTLSVerify: false };
}

/**
 * A cluster read over the network: its server and CA from the registry, and a user whose header
 * comes from `authenticator`. The user carries no `token` field, because client-node lets a user
 * token overwrite any authenticator's header.
 */
function remote(kc: KubeConfig, c: ClusterConfig, authenticator: Authenticator, user: User): KubeConfig {
  kc.addAuthenticator(authenticator);
  kc.loadFromClusterAndUser(remoteCluster(c), user);
  return kc;
}

/**
 * netatlas's own account in the cluster it runs in: the pod's service account token and CA, at
 * KUBERNETES_SERVICE_HOST and _PORT, as client-node's loadFromCluster sets them up.
 */
export function podKubeConfig(): KubeConfig {
  const kc = new KubeConfig();
  kc.loadFromCluster();
  return kc;
}

/**
 * A cluster added on the page is reached only past the address check, as its setup was: its record's server may resolve
 * to another address long after the setup checked it, and the same check holds for every later connection to it.
 */
const newKubeConfig = (c: ClusterConfig): KubeConfig => (c.login.type === 'added' ? new GuardedKubeConfig() : new KubeConfig());

/** What a KubeConfig asks outside the registry: the token netatlas holds for a cluster added on the page, and for tests the pod's AWS credentials and clock. */
export interface KubeConfigDeps {
  eks?: EksDeps;
  /**
   * The token netatlas holds now for a cluster added on the page, asked at each request. It is given, not imported:
   * the holder is start.ts, which imports this module.
   */
  heldToken?: (cluster: string) => string | undefined;
}

/** A KubeConfig that reads one registry cluster with the login the registry names. */
export function kubeConfigFor(c: ClusterConfig, deps: KubeConfigDeps = {}): KubeConfig {
  const kc = newKubeConfig(c);
  const login = c.login;
  switch (login.type) {
    case 'inCluster':
      return podKubeConfig();
    case 'token':
      return remote(kc, c, new TokenFileAuthenticator(), {
        name: c.name,
        authProvider: { name: TOKEN_FILE_PROVIDER, config: { file: login.tokenFile } },
      });
    case 'eks':
      return remote(kc, c, new EksAuthenticator(deps.eks), {
        name: c.name,
        authProvider: { name: EKS_PROVIDER, config: { clusterName: login.clusterName, region: login.region } },
      });
    case 'added':
      // The user names the cluster alone: a renewal swaps the token while this config stays, so the header is built at
      // each request from the token held then. With no holder given, every request fails before it connects.
      return remote(kc, c, new AddedTokenAuthenticator(deps.heldToken ?? (() => undefined)), {
        name: c.name,
        authProvider: { name: ADDED_PROVIDER, config: { cluster: c.name } },
      });
  }
}

/**
 * A KubeConfig for Apply's one write: the cluster as netatlas reaches it, with the person's token as
 * the only credential. No authenticator is added, so netatlas's own login can never stand in for it.
 * The cluster netatlas runs in is reached at KUBERNETES_SERVICE_HOST and _PORT, trusting the service
 * account's ca.crt, as client-node's loadFromCluster sets it up.
 */
export function kubeConfigWithToken(c: ClusterConfig, token: string): KubeConfig {
  const kc = newKubeConfig(c);
  let cluster = remoteCluster(c);
  if (c.login.type === 'inCluster') {
    kc.loadFromCluster();
    const { server, caFile } = kc.getCurrentCluster() ?? { server: '', caFile: undefined };
    cluster = { name: c.name, server, ...(caFile ? { caFile } : {}), skipTLSVerify: false };
  }
  kc.loadFromClusterAndUser(cluster, { name: c.name, token });
  return kc;
}

/**
 * Throws before anything connects when the server is written as an address netatlas never connects to (node:net
 * connects to one without a lookup), or when a proxy would resolve the server's name where netatlas cannot check it.
 */
function refuseUnchecked(cluster: Cluster | null): void {
  const refusal = addressRefusal(cluster?.server ?? '');
  if (refusal !== undefined) throw refusal;
  if (cluster?.proxyUrl) throw new Error('netatlas reaches a pasted cluster without a proxy');
}

/**
 * A KubeConfig that connects only past netatlas's address check, on both of the ways netatlas reaches an API server:
 * client-node's own clients connect with the options createDispatcherOptions returns, through the dispatcher
 * applySecurityAuthentication sets, and kubeRequester with the options applyToHTTPSOptions fills. The check travels
 * with the config, so no caller can leave it out.
 */
export class GuardedKubeConfig extends KubeConfig {
  override createDispatcherOptions(cluster: Cluster | null, agentOptions: AgentOptions): DispatcherOptions {
    refuseUnchecked(cluster);
    const options = super.createDispatcherOptions(cluster, agentOptions);
    // 'none' would send through the process's shared dispatcher, which checks nothing.
    return { type: 'agent', connect: { ...(options.type === 'agent' ? options.connect : {}), lookup: checkedLookup() } };
  }

  override async applySecurityAuthentication(context: Parameters<KubeConfig['applySecurityAuthentication']>[0]): Promise<void> {
    await super.applySecurityAuthentication(context);
    // createDispatcherOptions always asks for an agent, so client-node has set one.
    const dispatcher = context.getDispatcher();
    if (dispatcher === undefined) throw new Error('netatlas reaches a pasted cluster only through its own dispatcher');
    // client-node's fetch follows a redirect through this dispatcher, and node:net connects to an address without a
    // lookup, so each origin it is sent to is checked here, before its connection.
    context.setDispatcher(
      dispatcher.compose((dispatch) => (opts, handler) => {
        const refusal = addressRefusal(String(opts.origin));
        if (refusal !== undefined) throw refusal;
        return dispatch(opts, handler);
      }),
    );
  }

  override async applyToHTTPSOptions(opts: Parameters<KubeConfig['applyToHTTPSOptions']>[0]): Promise<void> {
    refuseUnchecked(this.getCurrentCluster());
    await super.applyToHTTPSOptions(opts);
    // node:https follows no redirect, so this lookup sees every name the request connects to.
    Object.assign(opts, { lookup: checkedLookup() });
  }
}

/**
 * The KubeConfig of a pasted cluster, built from the few fields readPaste read, never from the paste: its server and CA,
 * and the pasted token or client certificate as the only credential. No authenticator is added and no field names a
 * file, so loading it runs and reads nothing.
 */
export function pastedKubeConfig(name: string, p: Paste): GuardedKubeConfig {
  const kc = new GuardedKubeConfig();
  const user: User = 'token' in p.user ? { name, token: p.user.token } : { name, certData: p.user.certData, keyData: p.user.keyData };
  kc.loadFromClusterAndUser({ name, server: p.server, caData: p.caData, skipTLSVerify: false }, user);
  return kc;
}
