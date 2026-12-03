# shellcheck shell=bash
# Stops the script that sources it when this machine's kernel has no fanotify permission events, which Kubescape's node
# agent needs to start: node-agent.sh and kubescape-secrets.sh source it before they make their kind cluster, so a
# machine without them fails here, with the reason, and not much later at a wait for what the agent records. Each line
# it prints starts with the name of the script that sourced it, $0 in a sourced file.
#
# A kernel's build configuration is in /boot on most Linux distributions, and in /proc/config.gz when the kernel was
# built to carry its own (CONFIG_IKCONFIG_PROC). The line read is printed, so the job's log shows what the check saw and
# where. A kernel whose configuration cannot be read is not judged: the agent's own log, which the job prints, then says
# whether its fanotify events work.
config_file=/boot/config-$(uname -r)
if [ -r "$config_file" ] && config=$(cat "$config_file"); then
  :
elif config_file=/proc/config.gz && [ -r "$config_file" ] && config=$(gzip -dc "$config_file"); then
  :
else
  config_file=''
fi
if [ -z "$config_file" ]; then
  echo "${0##*/}: cannot read this kernel's configuration; the node agent's log says whether its fanotify events work"
else
  # Set, the line is CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y; unset, the configuration says "# ... is not set", or has no
  # line at all when fanotify itself is off.
  fanotify=$(grep -E '^(# )?CONFIG_FANOTIFY_ACCESS_PERMISSIONS[= ]' <<<"$config" || true)
  echo "${0##*/}: $config_file: ${fanotify:-no line for CONFIG_FANOTIFY_ACCESS_PERMISSIONS}"
  if [ "$fanotify" != CONFIG_FANOTIFY_ACCESS_PERMISSIONS=y ]; then
    echo "${0##*/}: this kernel has no fanotify permission events (CONFIG_FANOTIFY_ACCESS_PERMISSIONS), which Kubescape's node agent needs: run it on a machine whose kernel has them, as the netatlas-arm64 runners' kernels do (Amazon Linux 2023, kernel 6.12)" >&2
    exit 1
  fi
fi
