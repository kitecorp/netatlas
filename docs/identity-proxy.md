# Identity proxy: signing in with your identity provider

With `login.type: proxy`, people sign in to netatlas with your identity provider instead of the one username and password of its sign-in page. The chart then runs oauth2-proxy beside netatlas, in netatlas's pod. oauth2-proxy signs each person in and tells netatlas who they are, so the page shows their name, the log names them, and `login.proxy.writers` decides who may change things with netatlas's own account. [Install](install.md) covers the rest of the chart.

## How a request reaches netatlas

1. The browser opens netatlas's address, `login.proxy.address`: over https, with TLS that ends at the chart's ingress or in front of it, or on `http://localhost` through `kubectl port-forward`.
2. netatlas's Service sends the request to oauth2-proxy, on port 4180 of the pod.
3. Without oauth2-proxy's cookie, a page gets oauth2-proxy's own sign-in page, and a request under `/api/` gets `401`. With `--skip-provider-button` in `login.proxy.args`, a page goes straight to your provider.
4. With its cookie, oauth2-proxy deletes any `X-Forwarded-User` header the browser sent, sets it to the name of the person signed in, and forwards the request to netatlas on the pod's own address, `127.0.0.1:3000`.
5. netatlas listens on `127.0.0.1` only, so nothing outside the pod reaches it. It takes the person's name from `X-Forwarded-User` and from no other header, and the views column shows it as `Signed in as <name>`.

netatlas reads a name of 1 to 256 visible ASCII characters with no comma. A request without one is not signed in: a page sends it to `/sign-in`, which says `This netatlas takes who you are from the identity proxy in front of it, and this request reached it without a name it can read.` and links `Open netatlas through the proxy`, and an API request gets `401` with `Sign in first.` While such requests come, the log has a line a minute, `forwarded-user {"refused":<count>}`, which names no one.

netatlas refuses to start in this mode unless it listens on `127.0.0.1`, which the chart sets. Its own sign-in form is gone: `POST` and `DELETE /api/session` answer `404` with `This netatlas signs in through the identity proxy in front of it.`

## Before you install

Register netatlas as a client of your identity provider, with the redirect URL `<address>/oauth2/callback`, where `<address>` is `login.proxy.address`. Your provider gives you a client ID and a client secret.

Then make a Secret in netatlas's namespace with three keys: `client-id`, `client-secret` and `cookie-secret`, the key oauth2-proxy encrypts its cookie with, of 16, 24 or 32 bytes. This command makes one of 32 characters:

```sh
kubectl create namespace netatlas
kubectl -n netatlas create secret generic netatlas-oauth2 --from-literal=client-id='<client ID>' --from-literal=client-secret='<client secret>' --from-literal=cookie-secret="$(openssl rand -base64 32 | head -c 32)"
```

The chart only names the Secret, so neither secret is kept in Helm's release record. It also mounts the whole Secret at `/etc/oauth2-proxy`, for a file a flag names, such as your provider's CA with `--provider-ca-file=/etc/oauth2-proxy/ca.crt`.

Put any other secret your flags need in the same Secret, under the key named after its flag: `redis-password` and `redis-sentinel-password` for a Redis session store, `signature-key` for signed requests, `jwt-key` for a JWT signing key, and `github-token` for checking repository collaborators. oauth2-proxy reads each of those keys the Secret has, and `login.proxy.args` may not set those flags. Give a Redis session store its user name with `--redis-username` and its password under `redis-password`, not in the connection URL: `login.proxy.args` may not hold a URL with a user or a password.

## Install it

Save this as `values.yaml`, with your provider's issuer, your domain, your host and the Secret of its certificate:

```yaml
login:
  type: proxy
  proxy:
    existingSecret: netatlas-oauth2
    args:
      - --provider=oidc
      - --oidc-issuer-url=https://login.example.com
      - --email-domain=example.com
      - --prefer-email-to-user=true
      - --cookie-expire=12h
      - --cookie-refresh=1h
      - --code-challenge-method=S256
    writers:
      - <name>
ingress:
  enabled: true
  className: nginx
  host: netatlas.example.com
  tls:
    secretName: netatlas-tls
```

```sh
helm install netatlas oci://ghcr.io/kitecorp/charts/netatlas --version 0.14.0 --namespace netatlas -f values.yaml
```

What the example sets:

- `login.proxy.address` is left empty, so it is `https://<ingress.host>`. Without the chart's ingress, set it to the https address people open netatlas on, or to `http://localhost:<port>` for `kubectl port-forward`. A proxy or load balancer of your own in a pod also needs `networkPolicy.enabled: false`, or a NetworkPolicy of yours that admits it ([Who can reach netatlas](install.md#who-can-reach-netatlas)).
- `login.proxy.args` are oauth2-proxy's flags for your provider and for who may sign in, each one entry `--name=value` ([oauth2-proxy's configuration](https://oauth2-proxy.github.io/oauth2-proxy/configuration/overview)). `--email-domain` or `--allowed-group=<group>` says who may sign in, and oauth2-proxy does not start without `--email-domain` or a file of allowed addresses. `--email-domain=*` with a public provider lets in everyone with an account there.
- `--prefer-email-to-user=true` makes the e-mail address the name netatlas shows, logs and compares with `login.proxy.writers`. Without it, the name is your provider's `sub`, an ID that may say nothing to a reader. With it, a sign-in that gives no e-mail, such as one through an htpasswd file, reaches netatlas with no name and gets the sign-in page's text above. oauth2-proxy refuses an e-mail address only when the ID token marks it unverified, with `email_verified` set to false: a token without that claim passes with whatever address it holds. With `--insecure-oidc-allow-unverified-email`, or `--oidc-email-claim` set to a claim other than `email`, oauth2-proxy makes no such check.
- `--cookie-expire=12h` ends a sign-in after 12 hours, where oauth2-proxy's default is 168. `--cookie-refresh=1h` has oauth2-proxy check the session with your provider every hour, for a provider that supports it.
- `--code-challenge-method=S256` makes the sign-in use PKCE.
- `<name>` is a person who may change things with netatlas's own account (next section).

## Who may change things with netatlas's account

`login.proxy.writers` lists the people who may apply and create NetworkPolicies with netatlas's own account, and add, set up again and remove clusters on the page. Write each name exactly as the page shows it after `Signed in as`: netatlas compares names exactly, letter case included. With `--prefer-email-to-user=true` that is the person's e-mail address. Empty, the default, means everyone who signs in may. In mode viewer netatlas's account applies nothing, so the list covers the three cluster actions.

Everyone else sees every page. The editor offers them only their own token, the overview shows them no Add cluster, Add it, Remove or Set it up again, and `/clusters/add` shows them `netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.` in place of its form. netatlas's server refuses the same actions with `403`:

- Apply or Create policy with netatlas's account: `netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.` A write with their own token is not refused: Kubernetes decides what the token may do.
- Adding a cluster, or setting one up again: `netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.`
- Removing a cluster: `netatlas removes a cluster only for the people in login.proxy.writers.`

A change to the list takes effect when the pod restarts with it, which `helm upgrade` does: the list is in the ConfigMap, and a change to the ConfigMap restarts the pod. The list takes user names only, not groups ([What netatlas does not do yet](todo.md)).

## What the chart sets and refuses

oauth2-proxy runs as the second container of netatlas's pod, under the same restrictions: a user that is not root, no added capabilities and a root filesystem it cannot write to. Its image is `login.proxy.image`, pinned by tag and digest, and the chart refuses an image without its digest. Its resources are `login.proxy.resources`. `image.pullPolicy` applies to both containers: with `Never`, both images must already be on the node.

oauth2-proxy's container holds no token of netatlas's account. Kubernetes mounts the account's token into each container that mounts nothing at `/var/run/secrets/kubernetes.io/serviceaccount` itself, and the chart mounts an empty folder there in oauth2-proxy's container. So a flaw in oauth2-proxy, or a changed image, cannot use netatlas's token. It can still send netatlas any name, and netatlas then acts within its own checks ([What to know before you install it](#what-to-know-before-you-install-it)). netatlas's container keeps the token, with which it patches its two Secrets.

netatlas's probes reach `/api/health` through oauth2-proxy, so a proxy that stops answering also fails netatlas's liveness probe, and netatlas restarts after 6 failed checks, 20 seconds apart. oauth2-proxy's own probes read `/ping` and `/ready`. The chart makes no password Secret in this mode.

The chart sets these flags itself. With them oauth2-proxy forwards only to netatlas in the pod and replaces any name a browser sends, the probes need no sign-in, an API call without the cookie gets `401`, and the cookie stays on this host and on https:

```
--http-address=0.0.0.0:4180
--upstream=http://127.0.0.1:3000/
--redirect-url=<address>/oauth2/callback
--pass-user-headers=true
--pass-basic-auth=false
--skip-auth-strip-headers=true
--skip-auth-route=GET=^/api/health$
--api-route=^/api/
--cookie-name=__Host-netatlas-proxy
--cookie-secure=true
--cookie-httponly=true
--cookie-samesite=lax
--exclude-logging-path=/api/health
--silence-ping-logging=true
```

It refuses the install with one of these:

- `login.type must be password or proxy, not "<value>"`
- `login.type proxy takes no password: remove login.password and login.existingSecret, or set login.type: password`
- `login.type proxy needs login.proxy.existingSecret: a Secret in this namespace with client-id, client-secret and cookie-secret`
- `login.type proxy needs login.proxy.address, the https address people open netatlas on, or ingress.enabled with ingress.host`
- `login.proxy.address must be https://<host>, or http://localhost:<port> for kubectl port-forward, with no path: <value>`
- `login.proxy.args must be a list of oauth2-proxy flags, each one entry starting with --`
- `login.proxy.args may not set <flag>: the chart sets it`, for a flag above and for `--https-address`, `--basic-auth-password`, `--skip-auth-regex`, `--cookie-domain`, `--cookie-path`, `--config` and `--alpha-config`.
- `login.proxy.image must name the image by its digest, as the default does: <value>`
- `login.proxy.args may not set <flag>: keep it in the Secret login.proxy.existingSecret`, for `--client-id`, `--client-secret`, `--client-secret-file`, `--cookie-secret`, `--cookie-secret-file`, `--redis-password`, `--redis-sentinel-password`, `--signature-key`, `--jwt-key` and `--github-token`.
- `login.proxy.args may not set <flag>: netatlas takes no token from the proxy`, for `--pass-access-token` and `--pass-authorization-header`.
- `login.proxy.args may not hold a URL with a user or a password (<flag>): keep the password in the Secret login.proxy.existingSecret`, for a URL in any flag, such as `--redis-connection-url`, with each item of a comma-separated list checked. A URL with no user part, such as `redis://redis:6379`, is allowed.
- `login.proxy.writers must be a list of user names`
- `login.proxy.writers must hold names as the proxy sends them, 1 to 256 visible ASCII characters with no space or comma: <entry>`
- `login.proxy takes effect only with login.type: proxy: remove it, or set login.type: proxy`, when a `login.proxy` value is set with the password sign-in.
- `access mode installs no netatlas, so it takes no clusters, no ingress and no login: remove them, or set mode: writer`, for `login.type: proxy` in access mode.

## Signing out, and how long a sign-in lasts

Sign out, in the views column, goes to `/oauth2/sign_out`, which removes oauth2-proxy's cookie and opens oauth2-proxy's sign-in page, or your provider with `--skip-provider-button`. It does not end the session at your provider, so signing in again may not ask for a password.

A sign-in lasts as long as oauth2-proxy's cookie, `--cookie-expire`. A restart of the pod signs no one out, and a new `cookie-secret` signs everyone out. netatlas's own session cookie is neither set nor read in this mode. A page keeps its stream of changes open for less than a minute at a time and opens it again through oauth2-proxy, so a page left open after signing out stops updating within a minute.

## What to know before you install it

- **Whoever can port-forward to netatlas's pod can act as anyone.** netatlas believes the name in `X-Forwarded-User` because only the containers of its pod reach `127.0.0.1`. `kubectl port-forward` to the pod reaches that address too, so whoever holds `pods/portforward` in netatlas's namespace can send any name, a writer's included, and in mode writer apply with netatlas's account. The log then shows the name they chose. Kubernetes' default roles `edit` and `admin` give that right together with exec and reading Secrets, which hand over netatlas's keys anyway. What to do: give `pods/portforward`, `pods/exec` and reading Secrets in netatlas's namespace only to those who run netatlas.
- **Anything else in the pod can do the same.** So can whoever can exec into the pod, add an ephemeral container to it or change its Deployment, and any container a controller adds to the pod, such as a mesh's sidecar, which shares the pod's loopback. A mesh that hands the calls coming into the pod to its loopback would also let another pod reach netatlas's port and send any name. The chart sets no label against injection, because Istio from 1.10 and Linkerd from 2.11 hand those calls to the pod's own address, where netatlas does not listen. What to do: keep netatlas's namespace out of sidecar injection, and give the rights to change its Deployment only to those who run netatlas.
- **oauth2-proxy's image decides who everyone is.** A changed image could send any name. The chart pins it by digest, and refuses a `login.proxy.image` without one. What to do: if you set `login.proxy.image`, read its digest from the registry oauth2-proxy publishes it to, not from a mirror.
- **With `--prefer-email-to-user`, `login.proxy.writers` trusts your provider's e-mail address.** oauth2-proxy refuses an address only when the ID token marks it unverified, and a provider may put an address in the token that it does not vouch for, with no such mark. What to do: where your provider does not verify e-mail addresses, leave the flag off and list each writer's `sub` in `login.proxy.writers`, as the page shows it after `Signed in as`.
- **oauth2-proxy lets in whoever your flags let in.** netatlas cannot see who that is. Everyone it lets in sees every cluster. What to do: keep `--email-domain` or `--allowed-group` narrow, and set `login.proxy.writers`.
- **A person you remove at your provider keeps access for a while**, until oauth2-proxy's cookie expires, after 168 hours by default, or at its next refresh, which is off by default. What to do: set `--cookie-expire` and `--cookie-refresh` as the example does. A name you remove from `login.proxy.writers` loses its rights when the pod restarts with the new list.
- **Signing out of netatlas does not sign out of your provider.** `/oauth2/sign_out` removes only oauth2-proxy's cookie. What to do: sign out at your provider too on a shared computer.
