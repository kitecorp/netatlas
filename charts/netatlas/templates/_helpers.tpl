{{/*
writer and viewer name every object after the release: `helm install netatlas` makes `netatlas`, `netatlas-reader`,
`netatlas-login` and so on. access mode's objects keep fixed names instead (access.yaml).
*/}}
{{- define "netatlas.name" -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "netatlas.selectorLabels" -}}
app.kubernetes.io/name: netatlas
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "netatlas.labels" -}}
{{ include "netatlas.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{/* "true" when some cluster is read with netatlas's own ServiceAccount, which the reader role (and in writer the writer role) serves. */}}
{{- define "netatlas.inCluster" -}}
{{- range .Values.clusters -}}
{{- if eq ((.login | default dict).type | default "") "inCluster" -}}true{{- end -}}
{{- end -}}
{{- end -}}

{{/*
A ClusterRole whose rules are one file of files/, and the ClusterRoleBinding that gives it to `subjects`, from `root`
(the template's context), `name` (of the role and the binding), `rulesFile` and `subjects` (a list of RBAC subjects).
With `namespace`, a Role and RoleBinding in that namespace instead, so a rule that names one object there grants
nothing in any other namespace. The rules live in files so that netatlas's setup grants the same ones in each cluster
added on the page, and every role of every mode whose rules are a file is rendered here, so no mode writes its rules or
binding twice: writer and viewer give files/reader-rules.yaml, and in writer files/writer-rules.yaml, to netatlas's own
ServiceAccount and no group. access mode gives the reader rules, and with access.writer the writer rules, to netatlas,
the ServiceAccount a token login reads with, and to netatlas.dev:netatlas, the group an EKS access entry maps
netatlas's IAM role to (docs/eks.md); and files/renew-rules.yaml, in netatlas-access, to that ServiceAccount alone.
*/}}
{{- define "netatlas.readAccess" -}}
{{- $kind := ternary "Role" "ClusterRole" (not (empty .namespace)) -}}
apiVersion: rbac.authorization.k8s.io/v1
kind: {{ $kind }}
metadata:
  name: {{ .name }}
  {{- with .namespace }}
  namespace: {{ . }}
  {{- end }}
  labels:
    {{- include "netatlas.labels" .root | nindent 4 }}
rules:
  {{- .root.Files.Get .rulesFile | nindent 2 }}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: {{ $kind }}Binding
metadata:
  name: {{ .name }}
  {{- with .namespace }}
  namespace: {{ . }}
  {{- end }}
  labels:
    {{- include "netatlas.labels" .root | nindent 4 }}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: {{ $kind }}
  name: {{ .name }}
subjects:
  {{- toYaml .subjects | nindent 2 }}
{{- end -}}

{{/*
"true" when the chart renders the log Role in Kubescape's namespace (kubescape-operator.ksNamespace), whose one rule,
files/log-rules.yaml, lets netatlas read the node agent's log there and nowhere else. A Role in a namespace that is not
there fails the install, so with alerts.logRole auto the Role is made when this chart installs Kubescape, which makes
the namespace, or when the namespace exists at install or upgrade time: lookup asks the cluster then, and answers
nothing under a render with no cluster (helm template, a GitOps tool that renders on its own). always makes it without
asking, for such a render. Any other word would leave whether the Role is made unsaid, so it fails the render; the
mode's check in validate.yaml is written the same way, for the same reasons.
*/}}
{{- define "netatlas.logRole" -}}
{{- $kubescape := index .Values "kubescape-operator" -}}
{{- $logRole := (.Values.alerts | default dict).logRole -}}
{{- if not (and (kindIs "string" $logRole) (has $logRole (list "auto" "always"))) -}}
{{- fail (printf "alerts.logRole %q is not auto or always" (ternary "" (toString $logRole) (kindIs "invalid" $logRole))) -}}
{{- end -}}
{{- if or (eq $logRole "always") $kubescape.enabled (lookup "v1" "Namespace" "" $kubescape.ksNamespace) -}}true{{- end -}}
{{- end -}}

{{/*
The namespace of the log Role, kubescape-operator.ksNamespace, for the templates that render it. readAccess renders a
ClusterRole when it is given no namespace, and a log grant as a ClusterRole would read every pod's log in the cluster,
so an empty one fails the render here. validate.yaml refuses such a value first, with its own message; this stays so
that no later change to that check, or to a caller, can turn the log grant cluster-wide.
*/}}
{{- define "netatlas.logNamespace" -}}
{{- $namespace := (index .Values "kubescape-operator").ksNamespace -}}
{{- if empty $namespace -}}
{{- fail "the log Role needs kubescape-operator.ksNamespace: without a namespace it would grant every pod's log in the cluster" -}}
{{- end -}}
{{- $namespace -}}
{{- end -}}

{{/* netatlas's own ServiceAccount, as JSON: the one subject of every role writer and viewer bind. */}}
{{- define "netatlas.subjects" -}}
{{- toJson (list (dict "kind" "ServiceAccount" "name" (include "netatlas.name" .) "namespace" .Release.Namespace)) -}}
{{- end -}}

{{/*
"true" with login.type proxy: oauth2-proxy runs beside netatlas in its pod and names the person, and netatlas takes no
password. validate.yaml has refused any other value than password or proxy before a template asks.
*/}}
{{- define "netatlas.proxyLogin" -}}
{{- if eq (toString .Values.login.type) "proxy" -}}true{{- end -}}
{{- end -}}

{{/*
"true" when netatlas makes the password itself: the sign-in takes a password, and neither login.password nor
login.existingSecret is set. Only then does the chart render <release>-login, the Secret netatlas fills, and only then
does netatlas's Role name it.
*/}}
{{- define "netatlas.makesPassword" -}}
{{- if not (or (include "netatlas.proxyLogin" .) .Values.login.password .Values.login.existingSecret) -}}true{{- end -}}
{{- end -}}

{{/*
The Secret that holds the password: the person's existingSecret; <release>-login-values, which holds login.password; or
<release>-login, which netatlas fills with the password it makes. A password from values never goes into
<release>-login: Helm applies server side, which refuses Helm a field netatlas's patch wrote, so an install that began
with a made password could not be upgraded to one in values. With login.type proxy there is no password, so none.
*/}}
{{- define "netatlas.loginSecret" -}}
{{- if not (include "netatlas.proxyLogin" .) -}}
{{- if .Values.login.existingSecret -}}
{{- .Values.login.existingSecret -}}
{{- else if .Values.login.password -}}
{{- printf "%s-login-values" (include "netatlas.name" .) -}}
{{- else -}}
{{- printf "%s-login" (include "netatlas.name" .) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* The Secret netatlas keeps each cluster added on the page in, one key per cluster. */}}
{{- define "netatlas.clustersSecret" -}}
{{- printf "%s-clusters" (include "netatlas.name" .) -}}
{{- end -}}

{{/* Where the password's Secret is mounted; netatlas reads the file password there. */}}
{{- define "netatlas.loginDir" -}}
/var/run/netatlas/login
{{- end -}}

{{/* Where <release>-clusters is mounted, one file per cluster added on the page. */}}
{{- define "netatlas.addedDir" -}}
/var/run/netatlas/added
{{- end -}}

{{/*
"true" when the chart renders the NetworkPolicy on netatlas's pod: it is on, and the ingress is off, since the ingress
controller must reach the pod. The notes say which way it went.
*/}}
{{- define "netatlas.networkPolicy" -}}
{{- if and .Values.networkPolicy.enabled (not .Values.ingress.enabled) -}}true{{- end -}}
{{- end -}}

{{/*
netatlas answers only to the host names the chart knows. They are, besides localhost and an IP address, these, as
JSON: the Service's name <release>, the Service's two names inside the cluster, <release>.<namespace>.svc and
<release>.<namespace>.svc.cluster.local (<release>.<namespace> alone is not one of them), ingress.host while the
ingress is on, with login.type proxy the host of the address people open netatlas on, without its port, then
allowedHosts. Every name but allowedHosts comes from values the chart already has, so the default install keeps no list
by hand. The proxy keeps the browser's Host, so netatlas sees the address's host; an address made from ingress.host
names that host, which is listed once.
*/}}
{{- define "netatlas.hosts" -}}
{{- $service := include "netatlas.name" . -}}
{{- $namespaced := printf "%s.%s" $service .Release.Namespace -}}
{{- $hosts := list $service (printf "%s.svc" $namespaced) (printf "%s.svc.cluster.local" $namespaced) -}}
{{- if .Values.ingress.enabled -}}
{{- $hosts = append $hosts .Values.ingress.host -}}
{{- end -}}
{{- if include "netatlas.proxyLogin" . -}}
{{- $opened := (urlParse (include "netatlas.proxyAddress" .)).hostname -}}
{{- if not (has $opened $hosts) -}}
{{- $hosts = append $hosts $opened -}}
{{- end -}}
{{- end -}}
{{- toJson (concat $hosts .Values.allowedHosts) -}}
{{- end -}}

{{/*
The address people open netatlas on with login.type proxy: login.proxy.address, or https://<ingress.host> while the
ingress is on. validate.yaml refuses a proxy login that has neither.
*/}}
{{- define "netatlas.proxyAddress" -}}
{{- if .Values.login.proxy.address -}}
{{- .Values.login.proxy.address -}}
{{- else if .Values.ingress.enabled -}}
{{- printf "https://%s" .Values.ingress.host -}}
{{- end -}}
{{- end -}}

{{/*
The flags the chart gives oauth2-proxy, in order, as JSON. They decide whom netatlas trusts, so login.proxy.args may not
set any of them again (validate.yaml reads this list): the proxy listens on the pod's port 4180 and forwards only to
netatlas on the pod's loopback; it strips an X-Forwarded-User a person sends before it sets its own, and sends no
Authorization header; the kubelet's probe reaches /api/health with no sign-in; an API call without its cookie gets 401
rather than a sign-in page; and its cookie is bound to this host (the __Host- prefix), sent over https only, hidden from
scripts, and kept on the provider's cross-site callback (Lax). /api/health every 10 s would flood the request log, so
it is left out.
*/}}
{{- define "netatlas.proxyFlags" -}}
{{- toJson (list
  "--http-address=0.0.0.0:4180"
  "--upstream=http://127.0.0.1:3000/"
  (printf "--redirect-url=%s/oauth2/callback" (include "netatlas.proxyAddress" .))
  "--pass-user-headers=true"
  "--pass-basic-auth=false"
  "--skip-auth-strip-headers=true"
  "--skip-auth-route=GET=^/api/health$"
  "--api-route=^/api/"
  "--cookie-name=__Host-netatlas-proxy"
  "--cookie-secure=true"
  "--cookie-httponly=true"
  "--cookie-samesite=lax"
  "--exclude-logging-path=/api/health"
  "--silence-ping-logging=true"
) -}}
{{- end -}}

{{/*
The flags of oauth2-proxy that carry a secret beyond its client and cookie secrets, as JSON, each by its name without
the leading --. A value in login.proxy.args would be kept in Helm's release record and in every pod template, which
netatlas's own account reads, so validate.yaml refuses these flags there. oauth2-proxy reads each one from the
environment as well, so the proxy's container takes each from the key of the same name in login.proxy.existingSecret,
where the Secret has it.
*/}}
{{- define "netatlas.proxySecretKeys" -}}
{{- toJson (list "redis-password" "redis-sentinel-password" "signature-key" "jwt-key" "github-token") -}}
{{- end -}}

{{/*
oauth2-proxy's arguments, as JSON: the chart's flags, then login.proxy.args, the person's provider and who may sign in.
A flag given again replaces the chart's value, or adds to it for a flag that takes a list such as --upstream, so
validate.yaml refuses every flag of the chart's in login.proxy.args.
*/}}
{{- define "netatlas.proxyArgs" -}}
{{- toJson (concat (include "netatlas.proxyFlags" . | fromJsonArray) .Values.login.proxy.args) -}}
{{- end -}}

{{/*
The restrictions of every container in netatlas's pod, netatlas's and oauth2-proxy's: one definition, so the two cannot
drift apart. The pod's securityContext names the user. Neither may write to its root filesystem: netatlas writes only
to its two emptyDir volumes, and oauth2-proxy keeps its session in its cookie and runs with no writable file.
*/}}
{{- define "netatlas.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: [ALL]
{{- end -}}

{{/*
settings.json, what the server reads at start beside the registry. netatlas refuses to apply with its own account in
its own namespace too, so the release's namespace is added to apply.refusedNamespaces, once. The sign-in's fields sit
in one login object whose type names its form, because each form has fields of its own: the password's Secret and
file, or the address people open netatlas on and login.proxy.writers. tokenMinutes is how long the
server asks the token of each cluster added on the page to last. kubescapeNamespace is where netatlas reads the node
agent's log, in every cluster, and where the setup of a cluster added on the page makes the log Role. krane carries the
two texts as given: the server reads the rules in them, so one place owns what they mean.
*/}}
{{- define "netatlas.settings" -}}
{{- $refused := .Values.apply.refusedNamespaces -}}
{{- if not (has .Release.Namespace $refused) -}}
{{- $refused = append $refused .Release.Namespace -}}
{{- end -}}
{{- $login := dict -}}
{{- if include "netatlas.proxyLogin" . -}}
{{- $login = dict "type" "proxy" "address" (include "netatlas.proxyAddress" .) "writers" .Values.login.proxy.writers -}}
{{- else -}}
{{- $login = dict
  "type" "password"
  "username" (toString .Values.login.username)
  "makesPassword" (eq (include "netatlas.makesPassword" .) "true")
  "passwordSecret" (include "netatlas.loginSecret" .)
  "passwordFile" (printf "%s/password" (include "netatlas.loginDir" .))
-}}
{{- end -}}
{{- toJson (dict
  "mode" .Values.mode
  "release" .Release.Name
  "namespace" .Release.Namespace
  "login" $login
  "tokenMinutes" .Values.addedClusters.tokenMinutes
  "clustersSecret" (include "netatlas.clustersSecret" .)
  "addedDir" (include "netatlas.addedDir" .)
  "refusedNamespaces" $refused
  "hosts" (include "netatlas.hosts" . | fromJsonArray)
  "kubescapeNamespace" (index .Values "kubescape-operator").ksNamespace
  "krane" (dict "customRules" .Values.krane.customRules "allowList" .Values.krane.allowList)
) -}}
{{- end -}}

{{/* "true" when the value is a list of strings, the form validate.yaml asks of a list of names. */}}
{{- define "netatlas.isListOfStrings" -}}
{{- if kindIs "slice" . -}}
{{- $strings := true -}}
{{- range . -}}
{{- if not (kindIs "string" .) }}{{ $strings = false }}{{ end -}}
{{- end -}}
{{- if $strings }}true{{ end -}}
{{- end -}}
{{- end -}}

{{/* Where a token cluster's Secret is mounted; the registry points its token and CA files here. */}}
{{- define "netatlas.secretDir" -}}
/var/run/netatlas/clusters/{{ . }}
{{- end -}}

{{/* Where a cluster's Prometheus Secret is mounted; the registry points its auth files here. */}}
{{- define "netatlas.prometheusDir" -}}
/var/run/netatlas/prometheus/{{ . }}
{{- end -}}

{{/*
The registry file netatlas reads (clusters.yaml). A token cluster reads the token and CA its Secret
holds, and a Prometheus with bearer or basic auth reads the credentials its Secret holds, so their
entries name files under the Secret's mount instead of a secretName. Fields left out of the values
stay out, so netatlas's own checks name what is missing.
*/}}
{{- define "netatlas.registry" -}}
{{- $clusters := list -}}
{{- range .Values.clusters -}}
{{- $login := .login | default dict -}}
{{- $type := $login.type | default "" -}}
{{- $c := dict "name" .name -}}
{{- if eq $type "inCluster" -}}
{{- $_ := set $c "login" (dict "type" "inCluster") -}}
{{- else if eq $type "added" -}}
{{- /*
The record adding the cluster on the page wrote gives its server, CA and token, so a value for one would be a second
answer, and a token here would be kept in the ConfigMap and in Helm's release record. The message names the fields and
never repeats a value, which may be a token.
*/ -}}
{{- if or .server .caData $login.secretName $login.token -}}
{{- fail (printf "cluster %q has clusters[].login.type added, so it takes no server, caData, secretName or token: adding it on the page gives netatlas those" .name) -}}
{{- end -}}
{{- $_ := set $c "login" (dict "type" "added") -}}
{{- else -}}
{{- if .server }}{{ $_ := set $c "server" .server }}{{ end -}}
{{- if .caData }}{{ $_ := set $c "caData" .caData }}{{ end -}}
{{- if eq $type "token" -}}
{{- if not $login.secretName -}}
{{- fail (printf "cluster %q uses token login, so it needs login.secretName" .name) -}}
{{- end -}}
{{- $dir := include "netatlas.secretDir" .name -}}
{{- if not .caData }}{{ $_ := set $c "caFile" (printf "%s/ca.crt" $dir) }}{{ end -}}
{{- $_ := set $c "login" (dict "type" "token" "tokenFile" (printf "%s/token" $dir)) -}}
{{- else -}}
{{- $_ := set $c "login" (omit $login "secretName") -}}
{{- end -}}
{{- end -}}
{{- with .istio }}{{ $_ := set $c "istio" . }}{{ end -}}
{{- with .clusterDomain }}{{ $_ := set $c "clusterDomain" . }}{{ end -}}
{{- with .prometheus }}{{ $_ := set $c "prometheus" (include "netatlas.prometheus" (dict "name" $c.name "prometheus" .) | fromYaml) }}{{ end -}}
{{- $clusters = append $clusters $c -}}
{{- end -}}
{{- toYaml (dict "clusters" $clusters) -}}
{{- end -}}

{{/*
A cluster's prometheus entry in the registry, from its values (`name` and `prometheus`). Only bearer
and basic auth read a Secret; auth none sends no credentials, so it takes no secretName.
*/}}
{{- define "netatlas.prometheus" -}}
{{- $name := .name -}}
{{- $values := .prometheus -}}
{{- if not $values.url -}}
{{- fail (printf "cluster %q sets prometheus, so it needs prometheus.url" $name) -}}
{{- end -}}
{{- /* A user or password in the address would be written into the ConfigMap and the release history; the message leaves the address out, as it holds the password. */ -}}
{{- if regexMatch "^[^:/?#]+://[^/?#]*@" (toString $values.url) -}}
{{- fail (printf "cluster %q prometheus.url must not carry a user or password: use prometheus.auth basic with a Secret" $name) -}}
{{- end -}}
{{- $type := include "netatlas.prometheusAuthType" $values -}}
{{- if not (has $type (list "none" "bearer" "basic")) -}}
{{- fail (printf "cluster %q prometheus.auth.type %q is not none, bearer or basic" $name $type) -}}
{{- end -}}
{{- $p := dict "url" $values.url -}}
{{- if ne $type "none" -}}
{{- if not $values.auth.secretName -}}
{{- fail (printf "cluster %q uses prometheus %s auth, so it needs prometheus.auth.secretName" $name $type) -}}
{{- end -}}
{{- $dir := include "netatlas.prometheusDir" $name -}}
{{- if eq $type "bearer" -}}
{{- $_ := set $p "auth" (dict "type" "bearer" "tokenFile" (printf "%s/token" $dir)) -}}
{{- else -}}
{{- $_ := set $p "auth" (dict "type" "basic" "usernameFile" (printf "%s/username" $dir) "passwordFile" (printf "%s/password" $dir)) -}}
{{- end -}}
{{- end -}}
{{- with $values.caData }}{{ $_ := set $p "caData" . }}{{ end -}}
{{- with $values.clusterLabel }}{{ $_ := set $p "clusterLabel" . }}{{ end -}}
{{- toYaml $p -}}
{{- end -}}

{{/* A prometheus entry's auth type; no auth means none. */}}
{{- define "netatlas.prometheusAuthType" -}}
{{- (.auth | default dict).type | default "none" | toString -}}
{{- end -}}

{{/*
A Secret volume's name, `<prefix>-<name>` from `prefix` and the cluster's `name`. Kubernetes takes a
volume name of at most 63 characters, so fail the render instead of installing a Deployment the API
server refuses. The message names both limits, since one cluster may mount both Secrets.
*/}}
{{- define "netatlas.secretVolume" -}}
{{- $volume := printf "%s-%s" .prefix .name -}}
{{- if gt (len $volume) 63 -}}
{{- fail (printf "cluster %q is too long to name its Secret volume: at most 52 characters with a Prometheus Secret, 55 with a token Secret" .name) -}}
{{- end -}}
{{- $volume -}}
{{- end -}}

{{/*
The Secrets mounted beside netatlas, each with its volume name and folder: a token cluster's, then
its Prometheus's when that uses bearer or basic auth.
*/}}
{{- define "netatlas.secretMounts" -}}
{{- $out := list -}}
{{- range .Values.clusters -}}
{{- $name := .name -}}
{{- $login := .login | default dict -}}
{{- if eq ($login.type | default "") "token" -}}
{{- $out = append $out (dict "volume" (include "netatlas.secretVolume" (dict "prefix" "cluster" "name" $name)) "dir" (include "netatlas.secretDir" $name) "secretName" $login.secretName) -}}
{{- end -}}
{{- with .prometheus -}}
{{- if has (include "netatlas.prometheusAuthType" .) (list "bearer" "basic") -}}
{{- $out = append $out (dict "volume" (include "netatlas.secretVolume" (dict "prefix" "prometheus" "name" $name)) "dir" (include "netatlas.prometheusDir" $name) "secretName" .auth.secretName) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- toJson $out -}}
{{- end -}}
