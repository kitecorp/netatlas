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
The rules live in files so that netatlas's setup grants the same ones in each cluster added on the page, and every role
of every mode is rendered here, so no mode writes its rules or binding twice: writer and viewer give
files/reader-rules.yaml, and in writer files/writer-rules.yaml, to netatlas's own ServiceAccount and no group; access mode
gives the reader rules to netatlas, the ServiceAccount a token login reads with, and to netatlas.dev:netatlas, the group
an EKS access entry maps netatlas's IAM role to (docs/eks.md).
*/}}
{{- define "netatlas.readAccess" -}}
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: {{ .name }}
  labels:
    {{- include "netatlas.labels" .root | nindent 4 }}
rules:
  {{- .root.Files.Get .rulesFile | nindent 2 }}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: {{ .name }}
  labels:
    {{- include "netatlas.labels" .root | nindent 4 }}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: {{ .name }}
subjects:
  {{- toYaml .subjects | nindent 2 }}
{{- end -}}

{{/* netatlas's own ServiceAccount, as JSON: the one subject of every role writer and viewer bind. */}}
{{- define "netatlas.subjects" -}}
{{- toJson (list (dict "kind" "ServiceAccount" "name" (include "netatlas.name" .) "namespace" .Release.Namespace)) -}}
{{- end -}}

{{/*
"true" when netatlas makes the password itself: neither login.password nor login.existingSecret is set. Only then does
the chart render <release>-login, the Secret netatlas fills, and only then does netatlas's Role name it.
*/}}
{{- define "netatlas.makesPassword" -}}
{{- if not (or .Values.login.password .Values.login.existingSecret) -}}true{{- end -}}
{{- end -}}

{{/*
The Secret that holds the password: the person's existingSecret; <release>-login-values, which holds login.password; or
<release>-login, which netatlas fills with the password it makes. A password from values never goes into
<release>-login: Helm applies server side, which refuses Helm a field netatlas's patch wrote, so an install that began
with a made password could not be upgraded to one in values.
*/}}
{{- define "netatlas.loginSecret" -}}
{{- if .Values.login.existingSecret -}}
{{- .Values.login.existingSecret -}}
{{- else if .Values.login.password -}}
{{- printf "%s-login-values" (include "netatlas.name" .) -}}
{{- else -}}
{{- printf "%s-login" (include "netatlas.name" .) -}}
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
ingress is on, then allowedHosts. Every name but allowedHosts comes from values the chart already has, so the default
install keeps no list by hand.
*/}}
{{- define "netatlas.hosts" -}}
{{- $service := include "netatlas.name" . -}}
{{- $namespaced := printf "%s.%s" $service .Release.Namespace -}}
{{- $hosts := list $service (printf "%s.svc" $namespaced) (printf "%s.svc.cluster.local" $namespaced) -}}
{{- if .Values.ingress.enabled -}}
{{- $hosts = append $hosts .Values.ingress.host -}}
{{- end -}}
{{- toJson (concat $hosts .Values.allowedHosts) -}}
{{- end -}}

{{/*
settings.json, what the server reads at start beside the registry. netatlas refuses to apply with its own account in
its own namespace too, so the release's namespace is added to apply.refusedNamespaces, once.
*/}}
{{- define "netatlas.settings" -}}
{{- $refused := .Values.apply.refusedNamespaces -}}
{{- if not (has .Release.Namespace $refused) -}}
{{- $refused = append $refused .Release.Namespace -}}
{{- end -}}
{{- toJson (dict
  "mode" .Values.mode
  "release" .Release.Name
  "namespace" .Release.Namespace
  "username" (toString .Values.login.username)
  "makesPassword" (eq (include "netatlas.makesPassword" .) "true")
  "passwordSecret" (include "netatlas.loginSecret" .)
  "passwordFile" (printf "%s/password" (include "netatlas.loginDir" .))
  "clustersSecret" (include "netatlas.clustersSecret" .)
  "addedDir" (include "netatlas.addedDir" .)
  "refusedNamespaces" $refused
  "hosts" (include "netatlas.hosts" . | fromJsonArray)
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
